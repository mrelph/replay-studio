import type { Annotation } from '@/stores/drawingStore'
import type { VoiceClip } from '@/types/voice'
import { toast } from '@/components/ui/Toast'
import { useVoiceStore, voiceGeneration } from '@/stores/voiceStore'
import { frameIndexAt } from '@/utils/frames'
import { voiceAudioKey, voiceHoldEnd } from '@/utils/voiceClips'
import { getVoiceAudio, voiceAudioUrl } from './voiceAudio'
import { decodeTakeAudio, playTakeRange } from './takeAudio'
import { sameVoiceRecording } from './voiceEditing'

/** How far apart a sounding take source and the next piece's offset may be for the source to carry on into it. */
export const TAKE_SEAM_SECONDS = 0.25
/** How late a hold may fire (through the timeupdate fallback or during a forward shuttle, plus resume drift) and its frozen piece still carry on its predecessor's source. */
export const TAKE_HOLD_LATENESS_SECONDS = 0.6

export interface EffectiveHold {
  id: string
  time: number
  seconds: number
  voiceId?: string
}

/** The stable id of the hold on `time`'s frame. */
export function holdIdAt(time: number, fps: number): string {
  return `hold-${frameIndexAt(time, fps)}`
}

/** Every frame that holds: one entry per freeze carrier with freezeDuration > 0 and per frozen voice clip, merged per frame (seconds = the longer; time = the carrier's startTime when there is one). id is stable per frame. */
export function effectiveHolds(annotations: Annotation[], clips: VoiceClip[], fps: number): EffectiveHold[] {
  const holds: EffectiveHold[] = []
  const byFrame = new Map<number, EffectiveHold>()
  const firstVoice = new Map<number, number>()
  // Annotation order first: it is the order the player has always checked freezes in.
  for (const a of annotations) {
    if (!a.freezeDuration || a.freezeDuration <= 0) continue
    const frame = frameIndexAt(a.startTime, fps)
    const existing = byFrame.get(frame)
    if (existing) {
      existing.seconds = Math.max(existing.seconds, a.freezeDuration)
      continue
    }
    const hold: EffectiveHold = { id: holdIdAt(a.startTime, fps), time: a.startTime, seconds: a.freezeDuration }
    byFrame.set(frame, hold)
    holds.push(hold)
  }
  for (const clip of clips) {
    if (!clip.frozen) continue
    const frame = frameIndexAt(clip.startTime, fps)
    const offset = clip.take?.holdOffset ?? 0
    const existing = byFrame.get(frame)
    if (existing) {
      existing.seconds = Math.max(existing.seconds, voiceHoldEnd(clip))
      if (offset < (firstVoice.get(frame) ?? Infinity)) {
        existing.voiceId = clip.id
        firstVoice.set(frame, offset)
      }
      continue
    }
    // Same rule as findFreezeCarrierAt; a carrier set to 0 still owns the frame's time.
    const carriers = annotations.filter((a) => typeof a.freezeDuration === 'number' && frameIndexAt(a.startTime, fps) === frame)
    const carrier = carriers.find((a) => a.toolType === 'freeze') ?? carriers[0]
    const time = carrier?.startTime ?? clip.startTime
    const hold: EffectiveHold = { id: holdIdAt(time, fps), time, seconds: voiceHoldEnd(clip), voiceId: clip.id }
    byFrame.set(frame, hold)
    firstVoice.set(frame, offset)
    holds.push(hold)
  }
  return holds
}

/** The playing (non-frozen) clip whose start lies in (prevTime, curTime]. */
export function voiceCrossed(clips: VoiceClip[], prevTime: number, curTime: number): VoiceClip | undefined {
  return clips.find((clip) => !clip.frozen && clip.startTime > prevTime && clip.startTime <= curTime)
}

/** A playing clip at or after a hold's time on the hold's frame sounds after the hold, as in the export. */
function waitsOnHold(clip: VoiceClip, holdTime: number, fps: number): boolean {
  return clip.startTime >= holdTime && frameIndexAt(clip.startTime, fps) === frameIndexAt(holdTime, fps)
}

/** The playing clip to start on a timeupdate going prevTime → curTime. A hold firing at holdTime on the same tick cuts the window there: the video goes back to it. skipId is a clip already started when playback began on its frame. With fps, a clip waiting on the hold (waitsOnHold) is left for after it. */
export function voiceToStart(
  clips: VoiceClip[],
  prevTime: number,
  curTime: number,
  holdTime: number | null,
  skipId: string | null,
  fps?: number,
): VoiceClip | undefined {
  return voicesToStart(clips, prevTime, curTime, holdTime, skipId, fps)[0]
}

/** Every playing clip voiceToStart's rule admits (start in (prevTime, holdTime ?? curTime], not skipId, not waiting on the hold when fps is given), earliest first. */
export function voicesToStart(
  clips: VoiceClip[],
  prevTime: number,
  curTime: number,
  holdTime: number | null,
  skipId: string | null,
  fps?: number,
): VoiceClip[] {
  const end = holdTime ?? curTime
  return clips
    .filter((clip) => !clip.frozen && clip.id !== skipId && clip.startTime > prevTime && clip.startTime <= end)
    .filter((clip) => holdTime === null || fps === undefined || !waitsOnHold(clip, holdTime, fps))
    .sort((a, b) => a.startTime - b.startTime)
}

export interface VoiceAdvance {
  start: VoiceClip[]
  cursor: number
  clearSkip: boolean
}

/** Moves the voice cursor (playing clips at or before it are dealt with) on to `end`: the clips to start, the new cursor, and whether the clip started on playback's first frame (skip) is now behind. Never moves back, so each clip starts once whichever check (timeupdate or a frame) gets there first. With fps, `end` is a hold's time: clips waiting on it are not started and the cursor stays before them. */
export function advanceVoice(clips: VoiceClip[], cursor: number, end: number, skip: VoiceClip | null, fps?: number): VoiceAdvance {
  const clearSkip = skip !== null && end >= skip.startTime
  if (end <= cursor) return { start: [], cursor, clearSkip }
  const start = voicesToStart(clips, cursor, end, fps === undefined ? null : end, skip?.id ?? null, fps)
  const waiting =
    fps !== undefined &&
    clips.some((clip) => !clip.frozen && clip.id !== skip?.id && clip.startTime > cursor && clip.startTime <= end && waitsOnHold(clip, end, fps))
  if (!waiting) return { start, cursor: end, clearSkip }
  let next = cursor
  for (const clip of start) next = Math.max(next, clip.startTime)
  if (skip && skip.startTime < end) next = Math.max(next, skip.startTime)
  return { start, cursor: next, clearSkip: skip !== null && next >= skip.startTime }
}

/** The playing clips a hold kept waiting (waitsOnHold), earliest first: they start when playback goes on from the hold. */
export function voicesAfterHold(clips: VoiceClip[], hold: EffectiveHold, fps: number): VoiceClip[] {
  return clips.filter((clip) => !clip.frozen && waitsOnHold(clip, hold.time, fps)).sort((a, b) => a.startTime - b.startTime)
}

/** True when a playing clip starts after `time`: only then does the player watch every frame for its start. */
export function hasVoiceAhead(clips: VoiceClip[], time: number): boolean {
  return clips.some((clip) => !clip.frozen && clip.startTime > time)
}

/** The hold playback going prevTime → curTime fires: of those not yet fired with prevTime <= time <= curTime, the earliest by time (list order between equal times). */
export function crossedHold(holds: EffectiveHold[], triggered: ReadonlySet<string>, prevTime: number, curTime: number): EffectiveHold | undefined {
  let fired: EffectiveHold | undefined
  for (const hold of holds) {
    if (triggered.has(hold.id) || hold.time < prevTime || hold.time > curTime) continue
    if (!fired || hold.time < fired.time) fired = hold
  }
  return fired
}

/** The holds a play event must mark fired: while a take is logging, any play but the player's own hold resume skips the hold on the frame it starts from (`time`), since Play resumes at once there; otherwise none. */
export function holdsSkippedOnPlay(time: number, fps: number, logging: boolean, holdResume: boolean): string[] {
  return logging && !holdResume ? [holdIdAt(time, fps)] : []
}

/** True when a hold not yet fired lies at or after `time`: only then does the player watch every frame for it. */
export function hasHoldAhead(holds: EffectiveHold[], triggered: ReadonlySet<string>, time: number): boolean {
  return holds.some((hold) => !triggered.has(hold.id) && hold.time >= time)
}

interface FrameSource {
  requestVideoFrameCallback?: (callback: () => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

/** Runs `onFrame` on every video frame (requestVideoFrameCallback, else requestAnimationFrame) from start() until it returns false or stop() is called. */
export function createFrameLoop(video: FrameSource, onFrame: () => boolean) {
  let handle: number | null = null
  let byVideo = false
  const tick = () => {
    handle = null
    if (onFrame()) schedule()
  }
  const schedule = () => {
    if (typeof video.requestVideoFrameCallback === 'function') {
      byVideo = true
      handle = video.requestVideoFrameCallback(tick)
    } else if (typeof requestAnimationFrame === 'function') {
      byVideo = false
      handle = requestAnimationFrame(tick)
    }
  }
  return {
    start() {
      if (handle === null) schedule()
    },
    stop() {
      if (handle === null) return
      if (byVideo) video.cancelVideoFrameCallback?.(handle)
      else cancelAnimationFrame(handle)
      handle = null
    },
    get running() {
      return handle !== null
    },
  }
}

/** The playing clip whose start is on `time`'s frame: playback that begins there starts it. Given the holds, not a clip that waits on one of the frame's holds still to fire from `time` (untriggered, at or after `time`, at or before the clip's start): it sounds after that hold. */
export function voiceOnFrame(
  clips: VoiceClip[],
  time: number,
  fps: number,
  holds?: EffectiveHold[],
  triggered?: ReadonlySet<string>,
): VoiceClip | undefined {
  const frame = frameIndexAt(time, fps)
  const waiting = (holds ?? []).filter((hold) => !triggered?.has(hold.id) && hold.time >= time && frameIndexAt(hold.time, fps) === frame)
  return clips.find(
    (clip) => !clip.frozen && frameIndexAt(clip.startTime, fps) === frame && !waiting.some((hold) => waitsOnHold(clip, hold.time, fps)),
  )
}

type PlayerFactory = (url: string) => HTMLAudioElement
const defaultFactory: PlayerFactory = (url) => new Audio(url)
let playerFactory: PlayerFactory = defaultFactory

/** Test seam: replaces how clip audio elements are made; null restores it. */
export function setVoicePlayerFactory(factory: PlayerFactory | null): void {
  playerFactory = factory ?? defaultFactory
}

/** 'play': clips over moving video, several may overlap. 'hold': the frame's voice during a hold, one at a time. 'preview': click-to-hear, one at a time. */
export type VoiceChannel = 'play' | 'hold' | 'preview'

interface PlayingEntry {
  channel: VoiceChannel
  stop: () => void
  setVolume?: (volume: number) => void
}

const playing = new Set<PlayingEntry>()

useVoiceStore.subscribe((state, previous) => {
  if (state.mixLevels.narration !== previous.mixLevels.narration) {
    for (const entry of playing) entry.setVolume?.(state.mixLevels.narration)
  }
})

/** One take source sounding, carried on across contiguous pieces. `owner` is the piece now playing it; `ends` are the onEnds of every piece it has played. */
interface TakeRun {
  key: string
  from: number
  to: number
  position: () => number
  extend: (duration: number) => void
  owner: object
  piece: VoiceClip
  ends: Set<() => void>
  entry: PlayingEntry
}

const runs = new Set<TakeRun>()

/** The piece of the same take whose offset is where `clip` ends, if the store has one. */
export function takeSuccessor(clips: VoiceClip[], clip: VoiceClip): VoiceClip | undefined {
  const take = clip.take
  if (!take) return undefined
  const end = take.offset + clip.duration
  return clips.find((c) => c !== clip && c.take && sameVoiceRecording(c, clip) && Math.abs(c.take.offset - end) < 1e-6)
}

function contiguous(before: VoiceClip, after: VoiceClip): boolean {
  return before.take !== undefined && after.take !== undefined && sameVoiceRecording(before, after)
    && Math.abs(before.take.offset + before.duration - after.take.offset) < 1e-6
}

/** The playback run (not a preview) of `clip`'s take that would carry on into it: still before its scheduled end, within 0.25 s of the piece's offset, or for a frozen piece carrying on its contiguous predecessor anywhere in [offset − 0.25, offset + 0.6]. */
function carryingRun(clip: VoiceClip): TakeRun | undefined {
  const take = clip.take
  if (!take) return undefined
  const key = voiceAudioKey(clip)
  return [...runs].find((r) => {
    if (r.key !== key || r.entry.channel === 'preview') return false
    const position = r.position()
    // A source at its scheduled end has stopped, even before its ended event: it cannot carry on.
    if (position >= r.to - 0.001) return false
    const late = clip.frozen && contiguous(r.piece, clip) ? TAKE_HOLD_LATENESS_SECONDS : TAKE_SEAM_SECONDS
    return position >= take.offset - TAKE_SEAM_SECONDS && position <= take.offset + late
  })
}

/** Where the sounding source a frozen take piece would carry on stands now, or null when the piece would start its own. */
export function takeCarryPosition(clip: VoiceClip): number | null {
  return carryingRun(clip)?.position() ?? null
}

/** A take hold's length: a hold whose piece carries on a source at `position` absorbs how far the sound is ahead of (or behind) the piece's offset; a fresh source holds for `hold`. */
export function takeHoldSeconds(hold: number, offset: number, position: number | null): number {
  return position === null ? hold : Math.max(0, hold - (position - offset))
}

/** Plays a clip on `channel`; returns a stop function. A clip without `take` plays its whole file. A take piece plays its range of the take recording, past its end when the store has its contiguous successor (0.6 s before a frozen one, else 0.25 s); a source of the same take near the piece's offset carries on into it instead of a new one starting (carryingRun). A preview plays exactly the piece, beside playback. Starting a 'hold' or 'preview' clip stops the one already on that channel; 'play' clips overlap. `onEnd` runs once, when the clip's sound ends, fails or is stopped. */
export function playVoiceClip(clip: VoiceClip, onEnd?: () => void, channel: VoiceChannel = 'preview'): () => void {
  return clip.take ? playTakePiece(clip, onEnd, channel) : playVoice(clip.id, onEnd, channel)
}

function playTakePiece(clip: VoiceClip, onEnd: (() => void) | undefined, channel: VoiceChannel): () => void {
  const take = clip.take!
  const key = voiceAudioKey(clip)
  const preview = channel === 'preview'
  const successor = preview ? undefined : takeSuccessor(useVoiceStore.getState().clips, clip)
  const grace = successor ? (successor.frozen ? TAKE_HOLD_LATENESS_SECONDS : TAKE_SEAM_SECONDS) : 0
  const to = take.offset + clip.duration + grace
  const run = preview ? undefined : carryingRun(clip)
  for (const entry of [...playing]) {
    if (entry === run?.entry) continue
    // One recording never sounds twice in playback; a hold or preview replaces its channel's clip.
    const sameTake = !preview && entry.channel !== 'preview' && [...runs].some((r) => r.entry === entry && r.key === key)
    if (sameTake || (channel !== 'play' && entry.channel === channel)) entry.stop()
  }
  const owner = {}
  let done = false
  const end = () => {
    if (done) return
    done = true
    onEnd?.()
  }
  if (run) {
    if (to > run.to) {
      run.extend(to - run.from)
      run.to = to
    }
    run.owner = owner
    run.piece = clip
    run.entry.channel = channel
    run.ends.add(end)
    return pieceStop(run, owner, end)
  }
  const fresh: TakeRun = {
    key,
    from: take.offset,
    to,
    position: () => take.offset,
    extend: () => {},
    owner,
    piece: clip,
    ends: new Set([end]),
    entry: { channel, stop: () => {} },
  }
  const finish = () => {
    runs.delete(fresh)
    playing.delete(fresh.entry)
    for (const ended of [...fresh.ends]) ended()
  }
  const range = playTakeRange(key, take.offset, to - take.offset, finish, useVoiceStore.getState().mixLevels.narration)
  if (!range) {
    reportUnplayable(key)
    end()
    return () => {}
  }
  fresh.position = range.position
  fresh.extend = range.extend
  fresh.entry.stop = range.stop
  fresh.entry.setVolume = range.setVolume
  runs.add(fresh)
  playing.add(fresh.entry)
  return pieceStop(fresh, owner, end)
}

/** Stops the run while this piece plays it; once a later piece carries it on, only lets this piece go. */
function pieceStop(run: TakeRun, owner: object, end: () => void): () => void {
  return () => {
    if (run.owner === owner && runs.has(run)) run.entry.stop()
    else {
      run.ends.delete(end)
      end()
    }
  }
}

const UNREADABLE = "This take's audio could not be read"
const toasted = new Set<string>()
let toastedGeneration = -1

/** A take piece found no decoded audio: decode (or wait for the decode in flight) and, if the recording cannot be read, toast once for that take. */
function reportUnplayable(key: string): void {
  const generation = voiceGeneration()
  const report = () => {
    if (generation !== voiceGeneration()) return
    if (toastedGeneration !== generation) {
      toasted.clear()
      toastedGeneration = generation
    }
    if (toasted.has(key)) return
    toasted.add(key)
    toast('error', UNREADABLE)
  }
  const blob = getVoiceAudio(key)
  if (!blob) {
    report()
    return
  }
  void decodeTakeAudio(key, blob).then((buffer) => {
    if (!buffer) report()
  })
}

/** Decodes each take recording the clips use (project load), so their pieces can play. */
export function decodeTakes(clips: VoiceClip[]): void {
  const keys = new Set(clips.filter((clip) => clip.take).map(voiceAudioKey))
  for (const key of keys) {
    const blob = getVoiceAudio(key)
    if (blob) void decodeTakeAudio(key, blob)
  }
}

/** Plays a clip's audio from the start on `channel`; returns a stop function. Starting a 'hold' or 'preview' clip stops the one already on that channel; 'play' clips overlap. `onEnd` runs once, when the clip ends, fails or is stopped. */
function playVoice(id: string, onEnd?: () => void, channel: VoiceChannel = 'preview'): () => void {
  if (channel !== 'play') stopVoice(channel)
  const url = voiceAudioUrl(id)
  if (!url) {
    onEnd?.()
    return () => {}
  }
  const audio = playerFactory(url)
  audio.volume = useVoiceStore.getState().mixLevels.narration
  let done = false
  const finish = () => {
    if (done) return
    done = true
    audio.removeEventListener('ended', finish)
    audio.removeEventListener('error', finish)
    playing.delete(entry)
    onEnd?.()
  }
  const stop = () => {
    if (done) return
    audio.pause()
    finish()
  }
  const entry = { channel, stop, setVolume: (value: number) => { audio.volume = value } }
  audio.addEventListener('ended', finish)
  audio.addEventListener('error', finish)
  playing.add(entry)
  const played = audio.play()
  if (played) played.catch(finish)
  return stop
}

/** Stops the clips on `channel`, or every clip when no channel is given. */
export function stopVoice(channel?: VoiceChannel): void {
  for (const entry of [...playing]) if (!channel || entry.channel === channel) entry.stop()
}

/** Plays clips ('play' by default, or a take piece's hold voice on 'hold') with `target`'s volume lowered while any of them is sounding; the volume comes back when the last one ends or is stopped. A take run counts until its source ends. Returns the clip's stop function. */
export function createPlayingVoiceDuck(target: { volume: number }, volume: () => number, gain: () => number) {
  let sounding = 0
  const updateVolume = () => { target.volume = volume() * (sounding > 0 ? gain() : 1) }
  return {
    play(clip: VoiceClip, channel: VoiceChannel = 'play', onEnd?: () => void): () => void {
      sounding += 1
      updateVolume()
      return playVoiceClip(clip, () => {
        sounding -= 1
        updateVolume()
        onEnd?.()
      }, channel)
    },
    volumeChanged: updateVolume,
  }
}
