import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  startTakeRecorder,
  decodeTakeAudio,
  clearTakeAudio,
  playTakeRange,
  setTakeAudioContextFactory,
  TAKE_CLOCK_OFFSET_SECONDS,
} from './takeAudio'

function fakeTrack() {
  const listeners: (() => void)[] = []
  return {
    stop: vi.fn(),
    addEventListener: (type: string, fn: () => void) => {
      if (type === 'ended') listeners.push(fn)
    },
    dispatchEvent: (event: Event) => {
      if (event.type === 'ended') listeners.forEach((fn) => fn())
      return true
    },
    end: () => listeners.forEach((fn) => fn()),
  }
}

function fakeParam() {
  return { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() }
}

function fakeSource() {
  return {
    buffer: null as AudioBuffer | null,
    start: vi.fn(),
    stop: vi.fn(),
    connect: vi.fn((node: unknown) => node),
    disconnect: vi.fn(),
    onended: null as (() => void) | null,
  }
}

function fakeBuffer(channels: Float32Array[], sampleRate = 48000) {
  return {
    numberOfChannels: channels.length,
    length: channels[0].length,
    sampleRate,
    duration: channels[0].length / sampleRate,
    getChannelData: (i: number) => channels[i],
  } as unknown as AudioBuffer
}

class FakeContext {
  currentTime = 0
  destination = {}
  sources: ReturnType<typeof fakeSource>[] = []
  gains: { gain: ReturnType<typeof fakeParam>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = []
  destTrack = fakeTrack()
  close = vi.fn().mockResolvedValue(undefined)
  decodeAudioData = vi.fn(async (): Promise<AudioBuffer> => fakeBuffer([new Float32Array(4)]))
  createBufferSource() {
    const source = fakeSource()
    this.sources.push(source)
    return source
  }
  createGain() {
    const gain = { gain: fakeParam(), connect: vi.fn((node: unknown) => node), disconnect: vi.fn() }
    this.gains.push(gain)
    return gain
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    return fakeBuffer(Array.from({ length: channels }, () => new Float32Array(length)), sampleRate)
  }
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }))
  createMediaStreamDestination = vi.fn(() => ({ channelCount: 2, stream: { getTracks: () => [this.destTrack] } }))
  resume = vi.fn().mockResolvedValue(undefined)
}

class FakeMediaRecorder {
  state: 'inactive' | 'recording' = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  private startListeners: (() => void)[] = []
  addEventListener(type: string, fn: () => void) {
    if (type === 'start') this.startListeners.push(fn)
  }
  fireStart() {
    this.startListeners.forEach((fn) => fn())
  }
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['abc'], { type: 'audio/webm' }) })
    this.onstop?.()
  }
}

async function takeRecorder(onEnded = vi.fn()) {
  const ctx = new FakeContext()
  const micTrack = fakeTrack()
  const rec = new FakeMediaRecorder()
  const recorder = await startTakeRecorder({
    getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [micTrack] }),
    createRecorder: () => rec as unknown as MediaRecorder,
    createContext: () => ctx as unknown as AudioContext,
    onEnded,
  })
  return { ctx, micTrack, rec, recorder, onEnded }
}

const blob = { arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Blob

describe('startTakeRecorder', () => {
  it('records the context destination stream fed by the microphone', async () => {
    const { ctx, rec } = await takeRecorder()
    expect(ctx.createMediaStreamSource).toHaveBeenCalledTimes(1)
    expect(ctx.createMediaStreamDestination).toHaveBeenCalledTimes(1)
    expect(rec.state).toBe('recording')
  })

  it('records one channel and resumes its context', async () => {
    const { ctx } = await takeRecorder()
    expect(ctx.createMediaStreamDestination.mock.results[0].value.channelCount).toBe(1)
    expect(ctx.resume).toHaveBeenCalled()
  })

  it('now() is 0 before the start event and context time since it, less the clock offset, after', async () => {
    const { ctx, rec, recorder } = await takeRecorder()
    ctx.currentTime = 3
    expect(recorder.now()).toBe(0)
    rec.fireStart()
    ctx.currentTime = 5.5
    expect(recorder.now()).toBeCloseTo(2.5 - TAKE_CLOCK_OFFSET_SECONDS, 9)
  })

  it('stop returns the audio, stops the microphone and closes the context', async () => {
    const { ctx, micTrack, recorder } = await takeRecorder()
    const result = await recorder.stop()
    expect(result?.blob.size).toBe(3)
    expect(micTrack.stop).toHaveBeenCalled()
    expect(ctx.close).toHaveBeenCalledTimes(1)
  })

  it('keeps the microphone source node until stop, then disconnects it', async () => {
    const { ctx, recorder } = await takeRecorder()
    const source = ctx.createMediaStreamSource.mock.results[0].value
    expect(source.connect).toHaveBeenCalled()
    expect(source.disconnect).not.toHaveBeenCalled()
    await recorder.stop()
    expect(source.disconnect).toHaveBeenCalledTimes(1)
  })

  it('disconnects the microphone source node on cancel', async () => {
    const { ctx, recorder } = await takeRecorder()
    recorder.cancel()
    expect(ctx.createMediaStreamSource.mock.results[0].value.disconnect).toHaveBeenCalledTimes(1)
  })

  it('cancel stops the microphone and closes the context', async () => {
    const { ctx, micTrack, recorder } = await takeRecorder()
    recorder.cancel()
    expect(micTrack.stop).toHaveBeenCalled()
    expect(ctx.close).toHaveBeenCalledTimes(1)
  })

  it('reports the microphone track ending once, stops the microphone and keeps the audio', async () => {
    const { ctx, micTrack, recorder, onEnded } = await takeRecorder()
    micTrack.end()
    expect(onEnded).toHaveBeenCalledTimes(1)
    expect(micTrack.stop).toHaveBeenCalled()
    expect((await recorder.stop())?.blob.size).toBe(3)
    expect(onEnded).toHaveBeenCalledTimes(1)
    expect(ctx.close).toHaveBeenCalledTimes(1)
  })

  it('stops the microphone when the recorder stops by itself', async () => {
    const { micTrack, rec, onEnded } = await takeRecorder()
    rec.stop()
    expect(onEnded).toHaveBeenCalledTimes(1)
    expect(micTrack.stop).toHaveBeenCalled()
  })

  it('stops the microphone and closes the context when the recorder cannot be created', async () => {
    const ctx = new FakeContext()
    const micTrack = fakeTrack()
    await expect(
      startTakeRecorder({
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [micTrack] }),
        createRecorder: () => {
          throw new Error('no codec')
        },
        createContext: () => ctx as unknown as AudioContext,
      }),
    ).rejects.toThrow('no codec')
    expect(micTrack.stop).toHaveBeenCalled()
    expect(ctx.close).toHaveBeenCalled()
  })
})

describe('take audio playback', () => {
  let ctx: FakeContext

  beforeEach(() => {
    clearTakeAudio()
    ctx = new FakeContext()
    setTakeAudioContextFactory(() => ctx as unknown as AudioContext)
  })

  it('decodes once for two calls with the same key', async () => {
    const [a, b] = await Promise.all([decodeTakeAudio('k', blob), decodeTakeAudio('k', blob)])
    expect(await decodeTakeAudio('k', blob)).toBe(a)
    expect(b).toBe(a)
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1)
  })

  it('returns null for a rejected decode and tries again later', async () => {
    ctx.decodeAudioData.mockRejectedValueOnce(new Error('bad'))
    expect(await decodeTakeAudio('k', blob)).toBeNull()
    expect(await decodeTakeAudio('k', blob)).not.toBeNull()
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(2)
  })

  it('mixes a stereo decode down to mono', async () => {
    ctx.decodeAudioData.mockResolvedValueOnce(fakeBuffer([new Float32Array([1, 0]), new Float32Array([0, 1])]))
    const buffer = await decodeTakeAudio('k', blob)
    expect(buffer?.numberOfChannels).toBe(1)
    expect(Array.from(buffer!.getChannelData(0))).toEqual([0.5, 0.5])
  })

  it('returns null when the key is not decoded', () => {
    expect(playTakeRange('missing', 0, 1)).toBeNull()
  })

  it('plays the range, extends it without a second source and reports the position', async () => {
    await decodeTakeAudio('k', blob)
    ctx.currentTime = 10
    const play = playTakeRange('k', 2, 1.5)!
    expect(ctx.sources).toHaveLength(1)
    const source = ctx.sources[0]
    expect(source.start).toHaveBeenCalledWith(10, 2)
    expect(source.stop).toHaveBeenLastCalledWith(11.5)
    expect(ctx.gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 10.005)
    play.extend(4)
    expect(source.stop).toHaveBeenLastCalledWith(14)
    expect(ctx.sources).toHaveLength(1)
    ctx.currentTime = 11.25
    expect(play.position()).toBeCloseTo(3.25, 9)
  })

  it('stop() fades out and calls onEnd once', async () => {
    await decodeTakeAudio('k', blob)
    ctx.currentTime = 1
    const onEnd = vi.fn()
    const play = playTakeRange('k', 0, 5, onEnd)!
    ctx.currentTime = 2
    play.stop()
    const source = ctx.sources[0]
    expect(source.stop).toHaveBeenLastCalledWith(2.005)
    expect(ctx.gains[0].gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 2.005)
    source.onended?.()
    play.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('calls onEnd once when the source ends by itself', async () => {
    await decodeTakeAudio('k', blob)
    const onEnd = vi.fn()
    const play = playTakeRange('k', 0, 1, onEnd)!
    ctx.sources[0].onended?.()
    play.stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('clearTakeAudio stops every source and drops the cache', async () => {
    await decodeTakeAudio('k', blob)
    const onEnd = vi.fn()
    playTakeRange('k', 0, 1, onEnd)
    clearTakeAudio()
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(ctx.sources[0].stop).toHaveBeenCalledTimes(2)
    expect(playTakeRange('k', 0, 1)).toBeNull()
  })

  it('resumes the playback context when decoding and playing, ignoring a refusal', async () => {
    ctx.resume.mockRejectedValue(new Error('no'))
    await decodeTakeAudio('k', blob)
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    playTakeRange('k', 0, 1)
    expect(ctx.resume).toHaveBeenCalledTimes(2)
  })

  it('returns null when the mono mix-down throws', async () => {
    ctx.decodeAudioData.mockResolvedValueOnce(fakeBuffer([new Float32Array(2), new Float32Array(2)]))
    ctx.createBuffer = () => {
      throw new Error('out of memory')
    }
    await expect(decodeTakeAudio('k', blob)).resolves.toBeNull()
  })

  it('position() stops advancing once stopped', async () => {
    await decodeTakeAudio('k', blob)
    ctx.currentTime = 1
    const play = playTakeRange('k', 2, 5)!
    ctx.currentTime = 2
    play.stop()
    ctx.currentTime = 3
    expect(play.position()).toBeCloseTo(3, 9)
  })

  it('extend() inside the fade-out brings the gain back up from where it is, with no jump', async () => {
    await decodeTakeAudio('k', blob)
    ctx.currentTime = 10
    const play = playTakeRange('k', 0, 1)!
    const gain = ctx.gains[0].gain
    ctx.currentTime = 10.998
    gain.value = 0.4
    gain.setValueAtTime.mockClear()
    gain.linearRampToValueAtTime.mockClear()
    play.extend(2)
    expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(10.998)
    expect(gain.setValueAtTime.mock.calls[0]).toEqual([0.4, 10.998])
    expect(gain.linearRampToValueAtTime.mock.calls[0][0]).toBe(1)
    expect(gain.linearRampToValueAtTime.mock.calls[0][1]).toBeCloseTo(11.003, 9)
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 12)
    expect(ctx.sources[0].stop).toHaveBeenLastCalledWith(12)
  })

  it('extend() of a range under 10 ms keeps the start ramp', async () => {
    await decodeTakeAudio('k', blob)
    ctx.currentTime = 10
    const play = playTakeRange('k', 0, 0.008)!
    const gain = ctx.gains[0].gain
    ctx.currentTime = 10.002
    gain.value = 0.4
    gain.linearRampToValueAtTime.mockClear()
    play.extend(1)
    expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(10.002)
    expect(gain.linearRampToValueAtTime.mock.calls[0]).toEqual([1, 10.005])
    expect(gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 11)
  })
})
