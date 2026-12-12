import type { Clip, OutputSegment, VoiceMix, VoiceTrack } from '@/types/clip'
import type { VoiceClip, VoiceDuck } from '@/types/voice'
import { frameIndexAt } from '@/utils/frames'
import { DUCK_GAIN, voiceAudioKey, voiceHoldEnd } from '@/utils/voiceClips'
import { getVoiceAudio } from '@/voice/voiceAudio'
import { playOutSeconds } from '@/voice/takePieces'
import { frozenVoiceInside, segmentOutputDuration, type FreezeAnnotationLike } from './outputTimeline'
import type { SpeedStep } from './speedMap'

export const MAX_VOICE_CLIPS_PER_CLIP = 40
export const MAX_VOICE_PIECES_PER_CLIP = 400
const MIN_PLACED_SECONDS = 0.05
const MERGE_GAP_SECONDS = 0.3
const JOIN_OFFSET_EPSILON = 1e-6
/** Fraction of a source frame a take's next piece may start off its run's end in the output and still join it. */
const JOIN_OUT_FRAMES = 0.5

export interface VoicePlacement {
  id: string
  /** voiceAudioKey: the recording this placement plays from. */
  key: string
  /** Seconds into the recording; 0 for release 1 clips. */
  offset: number
  take: boolean
  outStart: number
  duration: number
  duck: boolean
  /** Take pieces: the source frame rate they were placed at, for the join tolerance. */
  fps?: number
}

type CarrierLike = FreezeAnnotationLike & { toolType?: string }

/** A frozen clip moved onto its frame's carrier keeps that carrier's freezeDuration here. */
export type AlignedVoiceClip = VoiceClip & { carrierFreeze?: number }

/**
 * Frozen voice clips moved onto the startTime of their frame's freeze carrier
 * (same rule as findFreezeCarrierAt: a carrier set to 0 counts too), so buildOutputTimeline merges the two into
 * one hold instead of two holds back to back. Other clips are returned as is.
 */
export function alignVoiceToCarriers(annotations: CarrierLike[], voiceClips: VoiceClip[], fps: number): AlignedVoiceClip[] {
  return voiceClips.map((clip) => {
    if (!clip.frozen) return clip
    const frame = frameIndexAt(clip.startTime, fps)
    const carriers = annotations.filter(
      (a) => typeof a.freezeDuration === 'number' && frameIndexAt(a.startTime, fps) === frame,
    )
    const carrier = carriers.find((a) => a.toolType === 'freeze') ?? carriers[0]
    return carrier ? { ...clip, startTime: carrier.startTime, carrierFreeze: carrier.freezeDuration ?? 0 } : clip
  })
}

/** Freeze entries for buildOutputTimeline: the annotations plus the frozen voice clips, aligned to their carriers and tagged (frameFps, aligned) so they are placed by frozenVoiceInside. An aligned entry holds the longer of the voice and its carrier, in case the carrier itself falls outside the clip. */
export function withVoiceFreezes(annotations: CarrierLike[], voiceClips: VoiceClip[], fps: number): FreezeAnnotationLike[] {
  const voice = alignVoiceToCarriers(annotations, voiceClips, fps)
    .filter((clip) => clip.frozen)
    .map((clip) => ({
      startTime: clip.startTime,
      freezeDuration: Math.max(voiceHoldEnd(clip), clip.carrierFreeze ?? 0),
      frameFps: fps,
      aligned: clip.carrierFreeze !== undefined,
    }))
  return [...annotations, ...voice]
}

/** The export's timing before the in point: its freeze entries (withVoiceFreezes) and speed steps. */
export interface VoiceTiming {
  freezes: FreezeAnnotationLike[]
  speedSteps?: SpeedStep[]
}

/** A playing take piece starting on a frame before the in point whose audio still runs there: the output seconds the full export plays from its start to the in point (playOutSeconds). Otherwise null. */
function leadIn(clip: Pick<Clip, 'start' | 'end'>, voice: AlignedVoiceClip, fps: number, timing?: VoiceTiming): number | null {
  if (!timing || !voice.take || voice.frozen || frameIndexAt(voice.startTime, fps) >= frameIndexAt(clip.start, fps)) return null
  const lead = playOutSeconds(voice.startTime, clip.start, timing.freezes, fps, timing.speedSteps)
  return voice.duration - lead > JOIN_OFFSET_EPSILON ? lead : null
}

/** Frozen clips: frozenVoiceInside, the rule buildOutputTimeline uses for their holds. Playing clips: startTime in [clip.start, clip.end); a playing take piece also on the in-point's own frame, where its frozen piece is held. */
function inClip(clip: Pick<Clip, 'start' | 'end'>, voice: AlignedVoiceClip, fps: number): boolean {
  if (voice.frozen) return frozenVoiceInside(clip, voice.startTime, fps, voice.carrierFreeze !== undefined)
  if (voice.take && frameIndexAt(voice.startTime, fps) === frameIndexAt(clip.start, fps) && voice.startTime < clip.end) return true
  return voice.startTime >= clip.start && voice.startTime < clip.end
}

/** Places clips inside the clip (inClip) on the output timeline. Frozen: the output start of the hold segment whose srcTime is on the clip's frame. Playing: output time of its source time (through play segments' speed); a playing take piece on a held frame starts at the end of that frame's hold. duration is cut at the output's end; a release 1 clip left with < 0.05 s is dropped, a take piece only when nothing is left. With `timing`, a playing take piece that started before the in point and still sounds there starts at 0 with what the full export plays at the in point (leadIn). duck is true for playing clips and every take piece. */
export function placeVoice(segments: OutputSegment[], clip: Pick<Clip, 'start' | 'end'>, voiceClips: AlignedVoiceClip[], fps: number, timing?: VoiceTiming): VoicePlacement[] {
  const starts: number[] = []
  let total = 0
  for (const segment of segments) {
    starts.push(total)
    total += segmentOutputDuration(segment)
  }

  const heldEndOf = (voice: AlignedVoiceClip): number | null => {
    const frame = frameIndexAt(voice.startTime, fps)
    let held = -1
    segments.forEach((s, i) => {
      if (s.kind === 'hold' && frameIndexAt(s.srcTime, fps) === frame) held = i
    })
    return held < 0 ? null : starts[held] + segmentOutputDuration(segments[held])
  }

  const outStartOf = (voice: AlignedVoiceClip): number | null => {
    if (voice.take && !voice.frozen) {
      const heldEnd = heldEndOf(voice)
      if (heldEnd !== null) return heldEnd
    }
    if (voice.frozen) {
      const frame = frameIndexAt(voice.startTime, fps)
      const sameFrame = (s: OutputSegment) => s.kind === 'hold' && frameIndexAt(s.srcTime, fps) === frame
      let index = segments.findIndex((s) => sameFrame(s) && s.kind === 'hold' && s.srcTime === voice.startTime)
      if (index < 0) index = segments.findIndex(sameFrame)
      return index < 0 ? null : starts[index] + (voice.take?.holdOffset ?? 0)
    }
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      if (segment.kind !== 'play' || voice.startTime >= segment.srcEnd) continue
      if (voice.startTime < segment.srcStart) return starts[i]
      return starts[i] + (voice.startTime - segment.srcStart) / (segment.speed ?? 1)
    }
    return null
  }

  const placements: VoicePlacement[] = []
  for (const voice of voiceClips) {
    const early = leadIn(clip, voice, fps, timing)
    if (early === null && !inClip(clip, voice, fps)) continue
    const outStart = early === null ? outStartOf(voice) : 0
    if (outStart === null) continue
    // A playing take piece kept on the in point's frame with no hold there starts at the in point.
    const lead = early ?? (voice.take && !voice.frozen && heldEndOf(voice) === null ? Math.max(0, clip.start - voice.startTime) : 0)
    const duration = Math.min(voice.duration - lead, total - outStart)
    if (voice.take ? !(duration > 0) : duration < MIN_PLACED_SECONDS) continue
    const placement: VoicePlacement = {
      id: voice.id,
      key: voiceAudioKey(voice),
      offset: (voice.take?.offset ?? 0) + lead,
      take: voice.take !== undefined,
      outStart,
      duration,
      duck: !voice.frozen || voice.take !== undefined,
    }
    if (voice.take) placement.fps = fps
    placements.push(placement)
  }
  return placements
}

/** Recordings: one per release 1 clip, one per take. Pieces: every voice clip in the clip. */
export function voiceLimitError(clip: Pick<Clip, 'start' | 'end'>, voiceClips: AlignedVoiceClip[], fps: number, timing?: VoiceTiming): string | null {
  const inside = voiceClips.filter((voice) => inClip(clip, voice, fps) || leadIn(clip, voice, fps, timing) !== null)
  const takes = new Set(inside.filter((voice) => voice.take).map(voiceAudioKey))
  const recordings = takes.size + inside.filter((voice) => !voice.take).length
  if (recordings > MAX_VOICE_CLIPS_PER_CLIP) return `Too many voice clips in this clip (max ${MAX_VOICE_CLIPS_PER_CLIP})`
  if (inside.length > MAX_VOICE_PIECES_PER_CLIP) return `Too many voice pieces in this clip (max ${MAX_VOICE_PIECES_PER_CLIP})`
  return null
}

/** Windows closer than twice the duck ramp are joined, in time order, so the game sound does not pump up between them. */
function mergeWindows(windows: { start: number; end: number }[]): { start: number; end: number }[] {
  const sorted = [...windows].sort((a, b) => a.start - b.start)
  const merged: { start: number; end: number }[] = []
  for (const w of sorted) {
    const last = merged[merged.length - 1]
    if (last && w.start - last.end < MERGE_GAP_SECONDS) last.end = Math.max(last.end, w.end)
    else merged.push({ ...w })
  }
  return merged
}

type Run = { offset: number; outStart: number; duration: number }

/** Each take's placements in output order, joined while they run on in the recording and start within half a frame of the run's end in the output. A run keeps its first piece's outStart and lasts the sum of its pieces. Keyed by the placement that starts each run. */
function takeRuns(placements: VoicePlacement[]): Map<VoicePlacement, Run> {
  const byKey = new Map<string, VoicePlacement[]>()
  for (const placement of placements) {
    if (!placement.take) continue
    const list = byKey.get(placement.key) ?? []
    list.push(placement)
    byKey.set(placement.key, list)
  }
  const runs = new Map<VoicePlacement, Run>()
  for (const list of byKey.values()) {
    let run: Run | null = null
    for (const placement of [...list].sort((a, b) => a.outStart - b.outStart)) {
      if (
        run &&
        Math.abs(placement.offset - (run.offset + run.duration)) <= JOIN_OFFSET_EPSILON &&
        placement.fps !== undefined &&
        Math.abs(placement.outStart - (run.outStart + run.duration)) <= JOIN_OUT_FRAMES / placement.fps
      ) {
        run.duration += placement.duration
        continue
      }
      run = { offset: placement.offset, outStart: placement.outStart, duration: placement.duration }
      runs.set(placement, run)
    }
  }
  return runs
}

export async function buildVoiceMix(
  placements: VoicePlacement[],
  duck: VoiceDuck,
  getAudio: (key: string) => Blob | undefined = getVoiceAudio,
): Promise<VoiceMix | undefined> {
  const runs = takeRuns(placements)
  const recordings: Uint8Array[] = []
  const takeRecording = new Map<string, number | null>()
  const recordingOf = async (key: string): Promise<number | null> => {
    const blob = getAudio(key)
    if (!blob) return null
    const data = new Uint8Array(await blob.arrayBuffer())
    if (data.byteLength === 0) return null
    recordings.push(data)
    return recordings.length - 1
  }
  const tracks: VoiceTrack[] = []
  const windows: { start: number; end: number }[] = []
  for (const placement of placements) {
    let recording: number | null
    if (placement.take) {
      if (!takeRecording.has(placement.key)) takeRecording.set(placement.key, await recordingOf(placement.key))
      recording = takeRecording.get(placement.key) ?? null
    } else {
      recording = await recordingOf(placement.key)
    }
    if (recording === null) continue
    const run = placement.take ? runs.get(placement) : placement
    if (run) tracks.push({ recording, offset: run.offset, outStart: run.outStart, duration: run.duration, exact: placement.take })
    if (placement.duck) windows.push({ start: placement.outStart, end: placement.outStart + placement.duration })
  }
  if (tracks.length === 0) return undefined
  return { recordings, tracks, duckWindows: mergeWindows(windows), duckGain: DUCK_GAIN[duck] }
}
