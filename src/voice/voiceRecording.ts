import { create } from 'zustand'
import { toast } from '@/components/ui/Toast'
import { useVideoStore, setVoiceRecordingProbe } from '@/stores/videoStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVoiceStore, voiceGeneration } from '@/stores/voiceStore'
import { useAppStore } from '@/stores/appStore'
import { findFreezeCarrierAt } from '@/utils/freezeFrame'
import { MAX_VOICE_SECONDS, MIN_VOICE_SECONDS, newVoiceClipId } from '@/utils/voiceClips'
import { frameIndexAt, timeForFrame } from '@/utils/frames'
import { useShortcutsStore, bindingToString } from '@/stores/shortcutsStore'
import { startVoiceRecorder, type VoiceRecorder } from './recorder'
import { microphoneConstraints, monitorMicrophone, useMicrophone } from './microphone'

interface RecordingState {
  startedAt: number
  startTime: number
  frozen: boolean
}

const PERMISSION_WAIT_MS = 500
const PERMISSION_TIMEOUT_MS = 15_000
const RECORDER_TIMEOUT_MS = 10_000
const NO_RESPONSE = 'Microphone did not respond. Try again.'
const MAC_MICROPHONE_OFF = 'Microphone access is off. Allow Replay Studio in System Settings > Privacy & Security > Microphone.'

export const useVoiceRecording = create<{ recording: RecordingState | null; pending: number }>(() => ({ recording: null, pending: 0 }))

type RecorderFactory = (onEnded: () => void) => Promise<VoiceRecorder>
export const startConfiguredVoiceRecorder: RecorderFactory = (onEnded) => startVoiceRecorder({
  onEnded,
  constraints: microphoneConstraints(),
  monitor: monitorMicrophone,
})
let recorderFactory = startConfiguredVoiceRecorder

export type VoiceRecordingSource = 'key' | 'button'

/** Test seam: replaces the microphone recorder; null restores it. */
export function setVoiceRecorderFactory(factory: RecorderFactory | null): void {
  recorderFactory = factory ?? startConfiguredVoiceRecorder
}

let active: VoiceRecorder | null = null
let starting = false
let releasedWhileStarting = false
let activeSource: VoiceRecordingSource = 'key'
let startingSource: VoiceRecordingSource = 'key'
let endRequested = false
let detach: (() => void) | null = null
let limitTimer: ReturnType<typeof setTimeout> | null = null

// takeRecording imports this module, so it registers how to tell that a take is running.
let takeRunningProbe: () => boolean = () => false
export function setTakeRunningProbe(probe: (() => boolean) | null): void {
  takeRunningProbe = probe ?? (() => false)
}

export function voiceRecordingRunning(): boolean {
  return starting || active !== null
}

setVoiceRecordingProbe(() => voiceRecordingRunning() || takeRunningProbe())

class NoResponse extends Error {}

/** Rejects with NoResponse after `ms`; a value that arrives later goes to `onLate`. */
function withTimeout<T>(promise: Promise<T>, ms: number, onLate?: (value: T) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      reject(new NoResponse())
    }, ms)
    promise.then(
      (value) => {
        if (timedOut) onLate?.(value)
        else {
          clearTimeout(timer)
          resolve(value)
        }
      },
      (error) => {
        if (timedOut) return
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function isMac(): boolean {
  return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform ?? '')
}

/** A frozen clip's time on `time`'s frame: its freeze carrier's startTime, else the time a freeze marker on that frame gets. */
export function frozenStartTime(time: number, fps: number): number {
  const carrier = findFreezeCarrierAt(useDrawingStore.getState().annotations as never, time, fps)
  return carrier ? carrier.startTime : timeForFrame(frameIndexAt(time, fps), fps)
}

/** True while the player holds a freeze frame by itself (its own pause and seek). */
export function inAutoHold(): boolean {
  const hold = useVideoStore.getState().autoHold
  return hold !== null && hold.endedAt === null
}

function teardown() {
  detach?.()
  detach = null
  if (limitTimer !== null) clearTimeout(limitTimer)
  limitTimer = null
}

function attach(video: HTMLVideoElement, frozen: boolean, startTime: number) {
  const { fps } = useVideoStore.getState()
  const startFrame = frameIndexAt(startTime, fps)
  const end = () => void endVoiceRecording()
  const onSeeking = () => {
    const { fps: rate, autoHold } = useVideoStore.getState()
    const frame = frameIndexAt(video.currentTime, rate)
    if (frozen) {
      if (frame !== startFrame) end()
      return
    }
    // A playing recording runs on through the player's own hold, as the export's voice does.
    if (autoHold && inAutoHold() && frame === frameIndexAt(autoHold.time, rate)) return
    end()
  }
  const onPause = () => {
    if (!inAutoHold()) end()
  }
  const unsubscribeStore = useVideoStore.subscribe((state, previous) => {
    if (state.videoElement !== previous.videoElement) {
      cancelVoiceRecording()
      return
    }
    const reverseBegan = state.reverseRate > 0 && previous.reverseRate === 0
    const shuttleBegan = state.shuttleBaseRate !== null && previous.shuttleBaseRate === null
    // Drawing or Freeze on the held frame clears the hold with no pause event: the video now stays paused.
    const holdTakenOver = previous.autoHold?.endedAt === null && state.autoHold === null && video.paused
    if (!frozen && (reverseBegan || shuttleBegan || holdTakenOver)) end()
  })
  if (frozen) {
    video.addEventListener('play', end)
  } else {
    video.addEventListener('pause', onPause)
    video.addEventListener('ended', end)
  }
  video.addEventListener('seeking', onSeeking)
  detach = () => {
    unsubscribeStore()
    video.removeEventListener('play', end)
    video.removeEventListener('seeking', onSeeking)
    video.removeEventListener('pause', onPause)
    video.removeEventListener('ended', end)
  }
}

/** The refusals a voice recording and a take share: true when one may start now. */
export function canStartRecording(): boolean {
  const { videoElement, reverseRate, shuttleBaseRate, slowRecording, playbackRate } = useVideoStore.getState()
  if (!videoElement || reverseRate > 0 || shuttleBaseRate !== null || slowRecording || useAppStore.getState().exportRunning || useMicrophone.getState().sampling) return false
  if (playbackRate !== 1) {
    toast('info', 'Set the speed to 1x to record')
    return false
  }
  return true
}

/** Asks for the microphone, then starts the recorder, with the permission and response timeouts; on failure shows why and returns null. */
export async function openMicrophone<R extends VoiceRecorder>(start: () => Promise<R>): Promise<{ recorder: R; waitedForPermission: boolean } | null> {
  let denied = false
  try {
    const askedAt = Date.now()
    const asking = window.electronAPI?.requestMicrophone?.()
    const granted = asking ? await withTimeout(asking, PERMISSION_TIMEOUT_MS) : undefined
    const waitedForPermission = Date.now() - askedAt > PERMISSION_WAIT_MS
    if (granted === false) {
      denied = true
      throw new Error('Microphone access denied')
    }
    const recorder = await withTimeout(start(), RECORDER_TIMEOUT_MS, (late) => late.cancel())
    return { recorder, waitedForPermission }
  } catch (error) {
    if (error instanceof NoResponse) toast('error', NO_RESPONSE)
    else toast('error', denied && isMac() ? MAC_MICROPHONE_OFF : 'Microphone not available')
    return null
  }
}

export async function beginVoiceRecording(source: VoiceRecordingSource = 'key'): Promise<void> {
  if (starting || active || takeRunningProbe() || !canStartRecording()) return
  const video = useVideoStore.getState()
  const videoElement = video.videoElement!

  const frozen = videoElement.paused
  // Taking the frame ends any automatic hold, so the player does not resume while the microphone starts.
  if (frozen) video.captureDrawFrame()

  starting = true
  startingSource = source
  endRequested = false
  releasedWhileStarting = false
  let recorder: VoiceRecorder | null = null
  const opened = await openMicrophone(() =>
    recorderFactory(() => {
      if (recorder && active === recorder) void endVoiceRecording(undefined, true)
    }),
  )
  starting = false
  if (!opened) return
  recorder = opened.recorder
  const { waitedForPermission } = opened

  if (endRequested || useVideoStore.getState().videoElement !== videoElement) {
    recorder.cancel()
    if (releasedWhileStarting && waitedForPermission) {
      const binding = useShortcutsStore.getState().getShortcut('video.voice')?.binding
      toast('info', binding ? `Microphone ready. Hold ${bindingToString(binding)} to record.` : 'Microphone ready.')
    }
    return
  }
  // The player's own hold may have paused a playing recording during the wait: it carries on from the hold's frame.
  if (frozen ? !videoElement.paused : videoElement.paused && !inAutoHold()) {
    recorder.cancel()
    toast('info', 'Recording cancelled: playback changed while the microphone was starting')
    return
  }
  // Read now, not before the wait: the clip starts where the microphone did (the frame may also have been stepped).
  const startTime = frozen ? frozenStartTime(videoElement.currentTime, useVideoStore.getState().fps) : videoElement.currentTime
  active = recorder
  activeSource = source
  useVoiceRecording.setState({ recording: { startedAt: Date.now(), startTime, frozen } })
  attach(videoElement, frozen, startTime)
  limitTimer = setTimeout(() => void endVoiceRecording(), MAX_VOICE_SECONDS * 1000)
}

/** `source` limits the call to recordings that source started (the key must not end a button recording). `lost` marks a microphone that stopped by itself. */
export async function endVoiceRecording(source?: VoiceRecordingSource, lost = false): Promise<void> {
  const recording = useVoiceRecording.getState().recording
  const recorder = active
  if (starting && (!source || source === startingSource)) {
    endRequested = true
    releasedWhileStarting = true
  }
  if (!recording || !recorder) return
  if (source && source !== activeSource) return
  const elapsed = (Date.now() - recording.startedAt) / 1000
  active = null
  teardown()
  useVoiceRecording.setState(state => ({ recording: null, pending: state.pending + 1 }))

  const generation = voiceGeneration()
  const result = await recorder.stop().finally(() => {
    useVoiceRecording.setState(state => ({ pending: state.pending - 1 }))
  })
  // A new video or project was loaded while the audio was being collected.
  if (generation !== voiceGeneration()) return
  if (!result) {
    toast('error', lost ? 'The microphone stopped: nothing recorded' : 'The recording was lost: nothing saved')
    return
  }
  const duration = Math.round(Math.min(elapsed, MAX_VOICE_SECONDS) * 100) / 100
  if (duration < MIN_VOICE_SECONDS) {
    if (lost) toast('error', 'The microphone stopped: nothing recorded')
    else toast('info', 'Voice clip too short: nothing recorded')
    return
  }
  if (lost) toast('error', 'The microphone stopped: the clip was cut short')
  useVoiceStore.getState().add(
    { id: newVoiceClipId(), startTime: recording.startTime, duration, frozen: recording.frozen, mime: result.mime },
    result.blob,
  )
  // As after drawing: the first Play previews the frame's new hold.
  const { videoElement, setPendingPreview } = useVideoStore.getState()
  if (recording.frozen && videoElement?.paused) setPendingPreview(recording.startTime)
}

export function cancelVoiceRecording(): void {
  if (starting) endRequested = true
  const recorder = active
  active = null
  teardown()
  useVoiceRecording.setState({ recording: null })
  recorder?.cancel()
}
