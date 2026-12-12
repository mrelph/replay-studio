import type { VoiceClip } from '@/types/voice'
import { newVoiceClipId, voiceAudioKey, voiceHoldSeconds } from '@/utils/voiceClips'
import { buildOutputTimeline, exportSpeedSteps, segmentOutputDuration, type FreezeAnnotationLike } from '@/export/outputTimeline'
import { alignVoiceToCarriers, placeVoice, withVoiceFreezes } from '@/export/voiceMix'
import type { SpeedRegionLike } from '@/export/speedMap'

export const MIN_VOICE_EDIT_SECONDS = 0.05
const EPSILON = 1e-6

interface VoiceEditPosition {
  startTime: number
  holdOffset?: number
  holdRemaining?: number
}

type VoiceClock = (seconds: number) => VoiceEditPosition

/** Maps seconds into the recording onto the source frame (and offset in a hold) shown at that point. */
export function voiceEditClock(
  clip: VoiceClip,
  probe: { fps: number; duration: number },
  annotations: FreezeAnnotationLike[],
  clips: VoiceClip[],
  speedRegions: SpeedRegionLike[],
): VoiceClock {
  const basicClock: VoiceClock = (seconds) => ({ startTime: clip.startTime + seconds })
  if (clip.frozen || probe.duration <= clip.startTime) return basicClock
  const range = { start: 0, end: probe.duration }
  const { fps } = probe
  const freezes = withVoiceFreezes(annotations, clips, fps)
  const speedSteps = exportSpeedSteps(speedRegions, probe)
  const { segments } = buildOutputTimeline(range, freezes, fps, speedSteps)
  const [aligned] = alignVoiceToCarriers(annotations, [clip], fps)
  const [placement] = placeVoice(segments, range, [aligned], fps, { freezes, speedSteps })
  if (!placement) return basicClock
  return (seconds) => {
    if (seconds === 0) return basicClock(0)
    let left = placement.outStart + seconds
    for (const segment of segments) {
      const duration = segmentOutputDuration(segment)
      if (left < duration - EPSILON) {
        return segment.kind === 'hold'
          ? { startTime: segment.srcTime, holdOffset: left, holdRemaining: duration - left }
          : { startTime: segment.srcStart + left * (segment.speed ?? 1) }
      }
      left = Math.max(0, left - duration)
    }
    return { startTime: probe.duration + left }
  }
}

export function validVoiceSection(clip: VoiceClip, from: number, to: number): boolean {
  return Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to <= clip.duration && to - from >= MIN_VOICE_EDIT_SECONDS - EPSILON
}

/** Creates a nondestructive slice, retaining its original video and recording positions. */
export function sliceVoice(clip: VoiceClip, from: number, to: number, id = clip.id, position: VoiceEditPosition = { startTime: clip.startTime + from }): VoiceClip {
  const duration = to - from
  const frozen = clip.frozen || position.holdOffset !== undefined
  const holdOffset = clip.frozen ? (clip.take?.holdOffset ?? 0) + from : position.holdOffset ?? 0
  const hold = clip.frozen
    ? Math.max(0, Math.min(to, voiceHoldSeconds(clip)) - from)
    : Math.min(duration, position.holdRemaining ?? duration)
  return {
    ...clip,
    id,
    startTime: clip.frozen ? clip.startTime : position.startTime,
    duration,
    frozen,
    take: {
      ...clip.take,
      id: clip.take?.id ?? clip.id,
      offset: (clip.take?.offset ?? 0) + from,
      ...(frozen ? { hold, holdOffset } : {}),
    },
  }
}

/** Changes one section to another recording while sharing the original on either side. */
export function replaceVoiceSection(
  clip: VoiceClip, from: number, to: number, mime: string, timeAt: VoiceClock,
): { clips: VoiceClip[]; target: VoiceClip } {
  const clips: VoiceClip[] = []
  if (from > EPSILON) clips.push(sliceVoice(clip, 0, from, newVoiceClipId()))
  const target = sliceVoice(clip, from, to, clip.id, timeAt(from))
  target.mime = mime
  target.take = { ...target.take!, offset: 0, recordingId: newVoiceClipId() }
  clips.push(target)
  if (to < clip.duration - EPSILON) clips.push(sliceVoice(clip, to, clip.duration, newVoiceClipId(), timeAt(to)))
  return { clips, target }
}

/** Recordings may differ between adjacent pieces of the same take after a re-record. */
export function sameVoiceRecording(a: VoiceClip, b: VoiceClip): boolean {
  return a.take !== undefined && b.take !== undefined && voiceAudioKey(a) === voiceAudioKey(b)
}
