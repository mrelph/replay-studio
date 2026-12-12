import { create } from 'zustand'
import { toast } from '@/components/ui/Toast'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useVoiceStore, voiceGeneration } from '@/stores/voiceStore'
import { exportSpeedSteps } from '@/export/outputTimeline'
import { frameIndexAt } from '@/utils/frames'
import { MAX_TAKE_SECONDS, newVoiceClipId } from '@/utils/voiceClips'
import { canStartRecording, frozenStartTime, inAutoHold, openMicrophone, setTakeRunningProbe, voiceRecordingRunning } from './voiceRecording'
import { decodeTakeAudio, startTakeRecorder, type TakeRecorder } from './takeAudio'
import { buildTakePieces, playOutSeconds, type TakeStop } from './takePieces'
import { effectiveHolds, holdsSkippedOnPlay, stopVoice, type EffectiveHold } from './voicePlayback'
import { microphoneConstraints, monitorMicrophone } from './microphone'
import type { Annotation } from '@/stores/drawingStore'
import type { VoiceClip } from '@/types/voice'

export type TakeEndReason = 'user' | 'seek' | 'reverse' | 'speed' | 'video-end' | 'limit' | 'microphone'

/** The recorder's audio ends a little before its clock: the take keeps recording this long after it ends, so a word in progress is not cut. */
const TAIL_MS = 120
/** A recorder that has not delivered its audio by then is given up as lost. */
const STOP_TIMEOUT_MS = 5000

const END_MESSAGES: Record<Exclude<TakeEndReason, 'user' | 'microphone'>, string> = {
  seek: 'Take saved: it stopped because the playhead jumped',
  reverse: 'Take saved: it stopped because reverse playback began',
  speed: 'Take saved: it stopped because the playback speed changed',
  'video-end': 'Take saved: it stopped at the end of the video',
  limit: 'Take saved: it stopped at the 10-minute limit',
}

export const useTakeRecording = create<{ take: { startedAt: number } | null; finalizing: boolean }>(() => ({ take: null, finalizing: false }))

type TakeRecorderFactory = (onEnded: () => void) => Promise<TakeRecorder>
const defaultFactory: TakeRecorderFactory = (onEnded) => startTakeRecorder({
  onEnded,
  constraints: microphoneConstraints(),
  monitor: monitorMicrophone,
})
let recorderFactory = defaultFactory

/** Test seam: replaces the take's microphone recorder; null restores it. */
export function setTakeRecorderFactory(factory: TakeRecorderFactory | null): void {
  recorderFactory = factory ?? defaultFactory
}

interface ActiveTake {
  recorder: TakeRecorder
  video: HTMLVideoElement
  startedPlayingAt: number | null
  stops: TakeStop[]
  /** The stop the coach is on now, not yet left. */
  open: { time: number; arrivedAt: number } | null
  /** On the recording's clock, when the player's own hold in progress began. */
  holdBeganAt: number | null
  detach: () => void
}

let phase: 'idle' | 'starting' | 'running' | 'ending' = 'idle'
// Bumped by cancelTake: a start or an end begun before it must not land.
let session = 0
let active: ActiveTake | null = null

/** True from the start of the microphone wait until the take's pieces are saved. */
export function takeRunning(): boolean {
  return phase !== 'idle'
}

/** True only while a take is attached and logging stops: not during the microphone wait, nor while its pieces are saved. */
export function takeLogging(): boolean {
  return phase === 'running'
}

/** The holds the video's play event marks fired (holdsSkippedOnPlay): while a take is logging, the frame playback starts from, unless the play is the player's own hold resume. */
export function takeResumeSkips(time: number, fps: number, holdResume: boolean): string[] {
  return holdsSkippedOnPlay(time, fps, takeLogging(), holdResume)
}

setTakeRunningProbe(takeRunning)

/** Export dialogs call this before starting: true (with a toast) while a take runs. */
export function exportBlockedByTake(): boolean {
  if (!takeRunning()) return false
  toast('info', 'Stop the take before exporting')
  return true
}

// The player asks on every video frame; the stores replace these arrays on every change.
let holdsCache: { annotations: Annotation[]; clips: VoiceClip[]; fps: number; taking: boolean; holds: EffectiveHold[] } | null = null

/** The holds the player fires: during a take, the annotations' alone, as the take's pieces and the export after the save count them. */
export function playerHolds(annotations: Annotation[], clips: VoiceClip[], fps: number): EffectiveHold[] {
  const taking = takeRunning()
  const last = holdsCache
  if (last && last.annotations === annotations && last.clips === clips && last.fps === fps && last.taking === taking) return last.holds
  const holds = effectiveHolds(annotations, taking ? [] : clips, fps)
  holdsCache = { annotations, clips, fps, taking, holds }
  return holds
}

/** Discards a running take because a new video or project is loading; toasts once. */
export function discardTake(): void {
  if (!takeRunning()) return
  cancelTake()
  toast('info', DISCARDED)
}

const DISCARDED = 'Take discarded: a new video or project was loaded'

function attach(take: ActiveTake): () => void {
  const { video, recorder } = take
  const now = () => recorder.now()
  const end = (reason: TakeEndReason) => void endTake(reason)
  const openStop = (time: number, arrivedAt: number) => {
    take.open = { time: frozenStartTime(time, useVideoStore.getState().fps), arrivedAt }
    take.holdBeganAt = null
  }
  // The coach ended the player's own hold on its frame by playing or stepping on: a stop from when the hold began.
  const closeHold = (time: number, leftByPlay: boolean) => {
    take.stops.push({ time: frozenStartTime(time, useVideoStore.getState().fps), arrivedAt: take.holdBeganAt ?? now(), leftAt: now(), leftByPlay })
    take.holdBeganAt = null
  }
  const closeStop = (leftByPlay: boolean) => {
    if (!take.open) return
    take.stops.push({ ...take.open, leftAt: now(), leftByPlay })
    take.open = null
  }
  const atOutPoint = () => {
    const { outPoint, isLooping, fps } = useVideoStore.getState()
    return outPoint !== null && !isLooping && frameIndexAt(video.currentTime, fps) >= frameIndexAt(outPoint, fps)
  }

  const onPlay = () => {
    const { autoHold } = useVideoStore.getState()
    if (autoHold && inAutoHold() && take.holdBeganAt !== null && !take.open) closeHold(autoHold.time, true)
    closeStop(true)
    take.holdBeganAt = null
  }
  const onPause = () => {
    if (inAutoHold() || take.open) return
    if (atOutPoint()) end('video-end')
    else openStop(video.currentTime, take.holdBeganAt ?? now())
  }
  const onSeeking = () => {
    const { fps, autoHold, inPoint, isLooping } = useVideoStore.getState()
    const frame = frameIndexAt(video.currentTime, fps)
    if (take.open) {
      const at = frameIndexAt(take.open.time, fps)
      // The same frame is the draw-frame snap; the next frame is a step forward.
      if (frame === at) return
      if (frame === at + 1) {
        closeStop(false)
        openStop(video.currentTime, now())
        return
      }
      end('seek')
      return
    }
    if (autoHold && inAutoHold()) {
      const held = frameIndexAt(autoHold.time, fps)
      if (frame === held) return
      if (frame === held + 1) {
        closeHold(autoHold.time, false)
        openStop(video.currentTime, now())
        return
      }
    }
    if (atOutPoint() || (isLooping && frame === frameIndexAt(inPoint ?? 0, fps))) end('video-end')
    else end('seek')
  }
  const onEnded = () => end('video-end')

  const unsubscribe = useVideoStore.subscribe((state, previous) => {
    if (state.videoElement !== previous.videoElement) {
      discardTake()
      return
    }
    if (state.reverseRate > 0 && previous.reverseRate === 0) return end('reverse')
    if (state.shuttleBaseRate !== null && previous.shuttleBaseRate === null) return end('speed')
    if (state.playbackRate !== previous.playbackRate) return end('speed')
    const holdActive = (hold: typeof state.autoHold) => hold !== null && hold.endedAt === null
    if (holdActive(state.autoHold) && !holdActive(previous.autoHold) && !take.open) take.holdBeganAt = now()
    // Play during the hold, heard by the player first: it ends the hold with the video already playing.
    if (holdActive(previous.autoHold) && state.autoHold?.endedAt != null && !video.paused && take.holdBeganAt !== null && !take.open) {
      closeHold(previous.autoHold!.time, true)
    }
    // Drawing, Freeze or a user pause on the held frame clears the hold with the video left paused: the coach stopped there.
    if (holdActive(previous.autoHold) && state.autoHold === null && video.paused && !take.open) {
      openStop(previous.autoHold!.time, take.holdBeganAt ?? now())
    }
    // The player's hold ran out on the out point and does not resume.
    if (holdActive(previous.autoHold) && state.autoHold?.endedAt != null && video.paused && atOutPoint()) end('video-end')
  })
  video.addEventListener('play', onPlay)
  video.addEventListener('pause', onPause)
  video.addEventListener('seeking', onSeeking)
  video.addEventListener('ended', onEnded)
  const limit = setTimeout(() => end('limit'), MAX_TAKE_SECONDS * 1000)
  return () => {
    unsubscribe()
    clearTimeout(limit)
    video.removeEventListener('play', onPlay)
    video.removeEventListener('pause', onPause)
    video.removeEventListener('seeking', onSeeking)
    video.removeEventListener('ended', onEnded)
  }
}

async function beginTake(): Promise<void> {
  if (phase !== 'idle' || voiceRecordingRunning() || !canStartRecording()) return
  const video = useVideoStore.getState()
  const videoElement = video.videoElement!
  // Taking the frame ends any automatic hold, so the player does not resume while the microphone starts.
  if (videoElement.paused) video.captureDrawFrame()

  const mine = ++session
  phase = 'starting'
  let recorder: TakeRecorder | null = null
  let endedEarly = false
  const opened = await openMicrophone(() =>
    recorderFactory(() => {
      if (!recorder) endedEarly = true
      else if (active?.recorder === recorder) void endTake('microphone')
    }),
  )
  if (mine !== session) {
    opened?.recorder.cancel()
    return
  }
  if (!opened) {
    phase = 'idle'
    return
  }
  recorder = opened.recorder
  const state = useVideoStore.getState()
  if (state.videoElement !== videoElement) {
    recorder.cancel()
    phase = 'idle'
    return
  }
  if (state.reverseRate > 0 || state.shuttleBaseRate !== null || state.playbackRate !== 1) {
    recorder.cancel()
    phase = 'idle'
    toast('info', 'Take cancelled: playback changed while the microphone was starting')
    return
  }
  // Read now, not before the wait: the take starts where the microphone did.
  const holding = inAutoHold()
  const frozen = videoElement.paused && !holding
  const take: ActiveTake = {
    recorder,
    video: videoElement,
    startedPlayingAt: frozen ? null : videoElement.currentTime,
    stops: [],
    open: frozen ? { time: frozenStartTime(videoElement.currentTime, state.fps), arrivedAt: 0 } : null,
    holdBeganAt: holding ? 0 : null,
    detach: () => {},
  }
  take.detach = attach(take)
  active = take
  phase = 'running'
  // Voice already sounding would be recorded by the microphone.
  stopVoice()
  useTakeRecording.setState({ take: { startedAt: Date.now() } })
  // The microphone stopped before the take had its recorder.
  if (endedEarly) void endTake('microphone')
}

export async function toggleTake(): Promise<void> {
  if (phase === 'idle') return beginTake()
  if (phase === 'starting') cancelTake()
  else if (phase === 'running') return endTake('user')
}

export async function endTake(reason: TakeEndReason = 'user'): Promise<void> {
  if (phase === 'starting') {
    cancelTake()
    return
  }
  const take = active
  if (phase !== 'running' || !take) return
  active = null
  phase = 'ending'
  const mine = session
  take.detach()
  const endedAt = take.recorder.now()
  if (take.open) take.stops.push({ ...take.open, leftAt: endedAt, leftByPlay: false })
  useTakeRecording.setState({ take: null, finalizing: true })

  const generation = voiceGeneration()
  await new Promise((resolve) => setTimeout(resolve, TAIL_MS))
  if (mine !== session) {
    take.recorder.cancel()
    return
  }
  let result: Awaited<ReturnType<TakeRecorder['stop']>> = null
  try {
    result = await stopWithin(take.recorder, STOP_TIMEOUT_MS)
  } catch {
    result = null
  }
  if (mine !== session) return
  try {
    // A new video or project was loaded while the audio was being collected.
    if (generation !== voiceGeneration() || useVideoStore.getState().videoElement !== take.video) {
      toast('info', DISCARDED)
      return
    }
    if (!result) {
      toast('error', 'The recording was lost: nothing saved')
      return
    }
    const { fps, duration } = useVideoStore.getState()
    const annotations = useDrawingStore.getState().annotations as never
    const takeId = newVoiceClipId()
    const { blob, mime } = result
    try {
      const speedSteps = exportSpeedSteps(useSpeedStore.getState().regions, { duration, fps })
      const pieces = buildTakePieces(
        { startedPlayingAt: take.startedPlayingAt, stops: take.stops, endedAt },
        (from, to) => playOutSeconds(from, to, annotations, fps, speedSteps),
        fps,
        { takeId, mime, newId: newVoiceClipId },
      )
      if (pieces.length === 0) {
        if (reason === 'microphone') toast('error', 'The microphone stopped: nothing recorded')
        else toast('info', 'Take too short: nothing recorded')
        return
      }
      useVoiceStore.getState().addTake(pieces, blob)
    } catch {
      toast('error', 'The take could not be saved')
      return
    }
    void decodeTakeAudio(takeId, blob)
    if (reason === 'microphone') toast('error', 'The microphone stopped: the take was saved up to there')
    else if (reason !== 'user') toast('info', END_MESSAGES[reason])
  } finally {
    phase = 'idle'
    useTakeRecording.setState({ finalizing: false })
  }
}

function stopWithin(recorder: TakeRecorder, ms: number): ReturnType<TakeRecorder['stop']> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const lost = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      recorder.cancel()
      resolve(null)
    }, ms)
  })
  return Promise.race([recorder.stop(), lost]).finally(() => clearTimeout(timer))
}

export function cancelTake(): void {
  if (phase === 'idle') return
  session++
  phase = 'idle'
  const take = active
  active = null
  useTakeRecording.setState({ take: null, finalizing: false })
  if (take) {
    take.detach()
    take.recorder.cancel()
  }
}
