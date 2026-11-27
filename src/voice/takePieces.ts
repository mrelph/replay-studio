import type { VoiceClip } from '@/types/voice'
import { buildOutputTimeline, type FreezeAnnotationLike } from '@/export/outputTimeline'
import type { SpeedStep } from '@/export/speedMap'
import { frameIndexAt } from '@/utils/frames'
import { MIN_TAKE_HOLD_SECONDS, MIN_VOICE_SECONDS } from '@/utils/voiceClips'

export interface TakeStop {
  time: number
  arrivedAt: number
  leftAt: number
  leftByPlay: boolean
}

export interface TakeLog {
  startedPlayingAt: number | null
  stops: TakeStop[]
  endedAt: number
}

/** Output seconds the export takes to play from `from` to `to`, counting holds on the frames strictly between them. */
export function playOutSeconds(from: number, to: number, annotations: FreezeAnnotationLike[], fps: number, speedSteps?: SpeedStep[]): number {
  const fromFrame = frameIndexAt(from, fps)
  const toFrame = frameIndexAt(to, fps)
  const between = annotations.filter((a) => {
    if (!a.freezeDuration || a.freezeDuration <= 0) return false
    const f = frameIndexAt(a.startTime, fps)
    return f > fromFrame && f < toFrame
  })
  return buildOutputTimeline({ start: from, end: to }, between, fps, speedSteps, fps).duration
}

function mergeSameFrame(stops: TakeStop[], fps: number): TakeStop[] {
  const merged: TakeStop[] = []
  for (const s of stops) {
    const last = merged[merged.length - 1]
    if (last && frameIndexAt(last.time, fps) === frameIndexAt(s.time, fps)) {
      merged[merged.length - 1] = { ...last, leftAt: s.leftAt, leftByPlay: s.leftByPlay }
    } else merged.push({ ...s })
  }
  return merged
}

/**
 * Turns a take's log into a chain of voice pieces over the one recording. A
 * kept stop's piece starts where the exported picture reaches its frame, so
 * the audio runs on unbroken in the export and each hold absorbs the drift.
 */
export function buildTakePieces(
  log: TakeLog,
  playOut: (from: number, to: number) => number,
  fps: number,
  make: { takeId: string; mime: string; newId: () => string }
): VoiceClip[] {
  if (log.endedAt < MIN_VOICE_SECONDS) return []
  const stops = mergeSameFrame(log.stops, fps)
  const pieces: VoiceClip[] = []
  let lastFrozen: VoiceClip | null = null

  let prevTime = log.startedPlayingAt ?? stops[0]?.time ?? 0
  let leave = 0
  let played = log.startedPlayingAt !== null

  const closeStretch = (end: number, asPlay: boolean) => {
    const duration = end - leave
    if (asPlay || !lastFrozen) {
      if (duration > 0) {
        pieces.push({ id: make.newId(), startTime: prevTime, duration, frozen: false, mime: make.mime, take: { id: make.takeId, offset: leave } })
      }
    } else lastFrozen.duration += duration
  }

  for (const s of stops) {
    const offset = leave + playOut(prevTime, s.time)
    const hold = s.leftAt - offset
    if (s.leftAt - s.arrivedAt < MIN_TAKE_HOLD_SECONDS || hold < MIN_TAKE_HOLD_SECONDS) {
      played ||= s.leftByPlay
      continue
    }
    closeStretch(offset, played)
    lastFrozen = { id: make.newId(), startTime: s.time, duration: hold, frozen: true, mime: make.mime, take: { id: make.takeId, offset, hold } }
    pieces.push(lastFrozen)
    prevTime = s.time
    leave = offset + hold
    played = s.leftByPlay
  }

  const endedPlaying = stops.length === 0 || stops[stops.length - 1].leftByPlay
  closeStretch(log.endedAt, played || endedPlaying)
  return pieces
}
