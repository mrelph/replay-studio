import type { VoiceClip, VoiceDuck } from '@/types/voice'
import { frameIndexAt } from '@/utils/frames'

export const MIN_VOICE_SECONDS = 0.3
export const MAX_VOICE_SECONDS = 120
export const MIN_TAKE_HOLD_SECONDS = 0.2
export const MAX_TAKE_SECONDS = 600
export const DUCK_GAIN: Record<VoiceDuck, number> = { low: 0.25, off: 0, full: 1 }

let counter = 0

export function newVoiceClipId(): string {
  counter += 1
  return `voice-${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 8)}`
}

export function voiceAudioKey(clip: VoiceClip): string {
  return clip.take?.recordingId ?? clip.take?.id ?? clip.id
}

export function voiceHoldSeconds(clip: VoiceClip): number {
  return clip.take?.hold ?? clip.duration
}

export function voiceHoldEnd(clip: VoiceClip): number {
  return (clip.take?.holdOffset ?? 0) + voiceHoldSeconds(clip)
}

/** The span of a take's pieces: frozen pieces count at their start, playing pieces to their end. */
export function takeRange(pieces: VoiceClip[]): { start: number; end: number } {
  let start = Infinity
  let end = -Infinity
  for (const piece of pieces) {
    start = Math.min(start, piece.startTime)
    end = Math.max(end, piece.frozen ? piece.startTime : piece.startTime + piece.duration)
  }
  return { start, end }
}

/** The frozen clip on `time`'s frame, if any. */
export function frozenVoiceAt(clips: VoiceClip[], time: number, fps: number): VoiceClip | undefined {
  const frame = frameIndexAt(time, fps)
  return clips.find((clip) => clip.frozen && frameIndexAt(clip.startTime, fps) === frame)
}

export function frozenVoicesAt(clips: VoiceClip[], time: number, fps: number): VoiceClip[] {
  const frame = frameIndexAt(time, fps)
  return clips.filter((clip) => clip.frozen && frameIndexAt(clip.startTime, fps) === frame)
    .sort((a, b) => (a.take?.holdOffset ?? 0) - (b.take?.holdOffset ?? 0))
}

/** Frozen clips as freeze entries for buildOutputTimeline. */
export function voiceFreezes(clips: VoiceClip[]): { startTime: number; freezeDuration: number }[] {
  return clips.filter((clip) => clip.frozen).map((clip) => ({ startTime: clip.startTime, freezeDuration: voiceHoldEnd(clip) }))
}

// Same rule as findFreezeCarrierAt; not imported because freezeFrame.ts pulls in fabric.
/** Longer of the frame's freeze carrier (freezeDuration, 0 if none) and its frozen voice clip. */
export function frameHoldSeconds(
  annotations: { startTime: number; freezeDuration?: number; toolType?: string }[],
  clips: VoiceClip[],
  time: number,
  fps: number,
): number {
  const frame = frameIndexAt(time, fps)
  const carriers = annotations.filter(
    (a) => typeof a.freezeDuration === 'number' && frameIndexAt(a.startTime, fps) === frame,
  )
  const carrier = carriers.find((a) => a.toolType === 'freeze') ?? carriers[0]
  const carrierSeconds = carrier?.freezeDuration ?? 0
  return Math.max(carrierSeconds, ...frozenVoicesAt(clips, time, fps).map(voiceHoldEnd))
}

/** Keeps well-formed entries only; used on project load. */
export function sanitizeVoiceClips(value: unknown): VoiceClip[] {
  if (!Array.isArray(value)) return []
  const clips: VoiceClip[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const { id, startTime, duration, frozen, mime, take } = entry as Record<string, unknown>
    if (typeof id !== 'string' || id === '' || typeof mime !== 'string' || typeof frozen !== 'boolean') continue
    if (typeof startTime !== 'number' || !Number.isFinite(startTime) || startTime < 0) continue
    if (typeof duration !== 'number' || !Number.isFinite(duration)) continue
    if (take !== undefined) {
      if (!take || typeof take !== 'object') continue
      const { id: takeId, offset, hold, holdOffset, recordingId } = take as Record<string, unknown>
      if (typeof takeId !== 'string' || takeId === '') continue
      if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0) continue
      if (duration <= 0 || duration > MAX_TAKE_SECONDS + 1) continue
      if (hold !== undefined && (typeof hold !== 'number' || !Number.isFinite(hold) || hold < 0 || hold > duration + 1e-6)) continue
      if (holdOffset !== undefined && (!frozen || typeof holdOffset !== 'number' || !Number.isFinite(holdOffset) || holdOffset < 0 || holdOffset > MAX_TAKE_SECONDS + 1)) continue
      if (recordingId !== undefined && (typeof recordingId !== 'string' || recordingId.length === 0)) continue
      clips.push({
        id, startTime, duration, frozen, mime,
        take: {
          id: takeId, offset,
          ...(hold === undefined ? {} : { hold }),
          ...(holdOffset === undefined ? {} : { holdOffset }),
          ...(recordingId === undefined ? {} : { recordingId }),
        },
      })
      continue
    }
    if (duration < MIN_VOICE_SECONDS || duration > MAX_VOICE_SECONDS + 1) continue
    clips.push({ id, startTime, duration, frozen, mime })
  }
  return clips
}
