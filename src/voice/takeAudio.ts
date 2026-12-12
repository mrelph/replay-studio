import { startVoiceRecorder, type VoiceRecorder, type VoiceRecorderDeps } from './recorder'

/** Measured in the spike (scripts/spike-take-audio): audio sounds 0.091 s later in the recording than the start event's context time. */
export const TAKE_CLOCK_OFFSET_SECONDS = -0.091
const FADE_SECONDS = 0.005

function resumeContext(ctx: AudioContext): void {
  try {
    Promise.resolve(ctx.resume?.()).catch(() => {})
  } catch {
    /* a context that cannot resume plays nothing */
  }
}

export interface TakeRecorder extends VoiceRecorder {
  now(): number
}

export async function startTakeRecorder(
  deps: VoiceRecorderDeps & { createContext?: () => AudioContext } = {},
): Promise<TakeRecorder> {
  const getUserMedia = deps.getUserMedia ?? navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices)
  if (!getUserMedia) throw new Error('Microphone not available')
  const mic = await getUserMedia({ audio: deps.constraints ?? true })
  const micTracks = mic.getTracks()
  const stopMeter = deps.monitor?.(mic)
  let released = false
  const releaseMic = () => {
    if (released) return
    released = true
    stopMeter?.()
    micTracks.forEach((track) => track.stop())
  }

  let ctx: AudioContext | null = null
  // Held for the recorder's life: an unreferenced source node can be collected and the recording go silent.
  let micSource: MediaStreamAudioSourceNode | null = null
  let closed = false
  const closeContext = () => {
    if (closed || !ctx) return
    closed = true
    micSource?.disconnect()
    micSource = null
    ctx.close().catch(() => {})
  }

  let destination: MediaStreamAudioDestinationNode
  try {
    ctx = (deps.createContext ?? (() => new AudioContext()))()
    destination = ctx.createMediaStreamDestination()
    destination.channelCount = 1
    micSource = ctx.createMediaStreamSource(mic)
    micSource.connect(destination)
    resumeContext(ctx)
  } catch (err) {
    releaseMic()
    closeContext()
    throw err
  }
  const context = ctx

  let t0: number | null = null
  let inner: VoiceRecorder
  try {
    inner = await startVoiceRecorder({
      getUserMedia: () => Promise.resolve(destination.stream),
      createRecorder: (stream) => {
        const recorder = deps.createRecorder ? deps.createRecorder(stream) : new MediaRecorder(stream)
        recorder.addEventListener('start', () => {
          t0 = context.currentTime
        })
        return recorder
      },
      onEnded: () => {
        releaseMic()
        deps.onEnded?.()
      },
    })
  } catch (err) {
    releaseMic()
    closeContext()
    throw err
  }

  micTracks.forEach((track) =>
    track.addEventListener?.('ended', () => {
      destination.stream.getTracks().forEach((t) => t.dispatchEvent(new Event('ended')))
    }),
  )

  return {
    now: () => (t0 === null ? 0 : context.currentTime - t0 - TAKE_CLOCK_OFFSET_SECONDS),
    stop: async () => {
      const result = await inner.stop()
      releaseMic()
      closeContext()
      return result
    },
    cancel: () => {
      inner.cancel()
      releaseMic()
      closeContext()
    },
  }
}

let contextFactory: (() => AudioContext) | null = null
let playbackContext: AudioContext | null = null
let generation = 0
const buffers = new Map<string, AudioBuffer>()
const pending = new Map<string, Promise<AudioBuffer | null>>()
const playing = new Set<() => void>()

function getPlaybackContext(): AudioContext {
  if (!playbackContext) playbackContext = (contextFactory ?? (() => new AudioContext()))()
  resumeContext(playbackContext)
  return playbackContext
}

export function setTakeAudioContextFactory(factory: (() => AudioContext) | null): void {
  contextFactory = factory
  playbackContext = null
}

function toMono(ctx: AudioContext, buffer: AudioBuffer): AudioBuffer {
  if (buffer.numberOfChannels <= 1) return buffer
  const mono = ctx.createBuffer(1, buffer.length, buffer.sampleRate)
  const out = mono.getChannelData(0)
  const channels = buffer.numberOfChannels
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < out.length; i++) out[i] += data[i] / channels
  }
  return mono
}

export function decodeTakeAudio(key: string, blob: Blob): Promise<AudioBuffer | null> {
  const cached = buffers.get(key)
  if (cached) return Promise.resolve(cached)
  const inFlight = pending.get(key)
  if (inFlight) return inFlight
  let ctx: AudioContext
  try {
    ctx = getPlaybackContext()
  } catch {
    return Promise.resolve(null)
  }
  const started = generation
  const promise = Promise.resolve()
    .then(() => blob.arrayBuffer())
    .then((data) => ctx.decodeAudioData(data))
    .then(
      (decoded) => {
        let buffer: AudioBuffer
        try {
          buffer = toMono(ctx, decoded)
        } catch {
          return null
        }
        if (started === generation) buffers.set(key, buffer)
        return buffer
      },
      () => null,
    )
    .finally(() => {
      if (pending.get(key) === promise) pending.delete(key)
    })
  pending.set(key, promise)
  return promise
}

export function clearTakeAudio(): void {
  generation++
  buffers.clear()
  pending.clear()
  Array.from(playing).forEach((stop) => stop())
}

export async function readRecordingDuration(blob: Blob): Promise<number | null> {
  try {
    const context = getPlaybackContext()
    return (await context.decodeAudioData(await blob.arrayBuffer())).duration
  } catch {
    return null
  }
}

export function playTakeRange(
  key: string,
  offset: number,
  duration: number,
  onEnd?: () => void,
  volume = 1,
): { stop(): void; extend(duration: number): void; position(): number; setVolume(volume: number): void } | null {
  const buffer = buffers.get(key)
  if (!buffer || !playbackContext) return null
  const ctx = playbackContext
  resumeContext(ctx)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const gain = ctx.createGain()
  const volumeGain = ctx.createGain()
  volumeGain.gain.value = volume
  source.connect(gain)
  gain.connect(volumeGain)
  volumeGain.connect(ctx.destination)

  const startAt = ctx.currentTime
  let endAt = startAt + duration
  let finished = false
  let stoppedAt: number | null = null

  const scheduleEnd = (fullFrom = startAt + FADE_SECONDS) => {
    gain.gain.setValueAtTime(1, Math.max(fullFrom, endAt - FADE_SECONDS))
    gain.gain.linearRampToValueAtTime(0, endAt)
    source.stop(endAt)
  }
  const finish = () => {
    if (finished) return
    finished = true
    playing.delete(stop)
    onEnd?.()
  }
  const stop = () => {
    if (finished) return
    const now = ctx.currentTime
    stoppedAt = now
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS)
    source.stop(now + FADE_SECONDS)
    finish()
  }

  source.onended = () => {
    source.disconnect()
    gain.disconnect()
    volumeGain.disconnect()
    finish()
  }
  gain.gain.setValueAtTime(0, startAt)
  gain.gain.linearRampToValueAtTime(1, startAt + FADE_SECONDS)
  source.start(startAt, offset)
  scheduleEnd()
  playing.add(stop)

  return {
    stop,
    setVolume: (next) => { volumeGain.gain.value = next },
    extend: (next: number) => {
      if (finished) return
      const now = ctx.currentTime
      const value = gain.gain.value
      gain.gain.cancelScheduledValues(now)
      gain.gain.setValueAtTime(value, now)
      // Back to full from wherever the gain is: the start ramp's own end, or one fade from now inside a fade-out.
      const full = now < startAt + FADE_SECONDS ? startAt + FADE_SECONDS : value < 1 ? now + FADE_SECONDS : now
      if (full > now) gain.gain.linearRampToValueAtTime(1, full)
      endAt = Math.max(startAt + next, full + FADE_SECONDS)
      scheduleEnd(full)
    },
    position: () => offset + Math.min(Math.max((stoppedAt ?? ctx.currentTime) - startAt, 0), endAt - startAt),
  }
}
