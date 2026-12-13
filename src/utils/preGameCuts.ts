import type { PreGameAnchor, PreGamePlay } from '@/types/preGame'

type Accuracy = 'recording' | 'exact' | 'interpolated' | 'estimated'
type Unmapped = { reason: string }
type MappedTime = { at: number; accuracy: Accuracy }

const MIN_CLIP_SECONDS = 0.1
const MAX_CLOCK_MS = 3_600_000
const accuracyRank: Record<Accuracy, number> = { recording: 0, exact: 1, interpolated: 2, estimated: 3 }

function validPeriod(period: number): boolean {
  return Number.isInteger(period) && ((period >= 0 && period <= 9) || period === 99)
}

function validClock(clock: number): boolean {
  return Number.isInteger(clock) && clock >= 0 && clock <= MAX_CLOCK_MS
}

function validDuration(duration: number): boolean {
  return Number.isFinite(duration) && duration > 0
}

function inVideo(at: number, duration: number): boolean {
  return Number.isFinite(at) && at >= 0 && at <= duration
}

function orderAnchors(anchors: PreGameAnchor[]): PreGameAnchor[] {
  return [...anchors].sort((a, b) => a.period - b.period || b.clockRemainingMs - a.clockRemainingMs)
}

function orderedAnchorIssue(anchors: PreGameAnchor[], duration: number): string | null {
  if (anchors.length && !validDuration(duration)) return 'Load a video before adding sync anchors.'
  let previous: PreGameAnchor | undefined
  for (const anchor of anchors) {
    if (!validPeriod(anchor.period) || !validClock(anchor.clockRemainingMs)) {
      return 'Enter a valid period and countdown clock.'
    }
    if (!Number.isSafeInteger(anchor.mediaTimeMs) || !inVideo(anchor.mediaTimeMs / 1000, duration)) {
      return 'Place the sync anchor within the loaded video.'
    }
    if (previous) {
      if (previous.period === anchor.period && previous.clockRemainingMs === anchor.clockRemainingMs) {
        return 'Use one sync anchor per period and clock time.'
      }
      if (previous.mediaTimeMs >= anchor.mediaTimeMs) {
        return 'Sync anchors must follow game order in the video.'
      }
    }
    previous = anchor
  }
  return null
}

/** Checks the anchors for one loaded recording. Video duration is in seconds. */
export function anchorIssue(anchors: PreGameAnchor[], duration: number): string | null {
  return orderedAnchorIssue(orderAnchors(anchors), duration)
}

function mapTime(
  directMs: number | null | undefined,
  period: number | null,
  clock: number | null | undefined,
  anchors: PreGameAnchor[],
  duration: number,
  missingReason: string,
): MappedTime | Unmapped {
  if (directMs != null) {
    const at = directMs / 1000
    if (Number.isSafeInteger(directMs) && inVideo(at, duration)) return { at, accuracy: 'recording' }
    return { reason: 'The recording time is outside the loaded video.' }
  }
  if (period == null || clock == null) return { reason: missingReason }
  if (!validPeriod(period) || !validClock(clock)) return { reason: 'The game clock or period is invalid.' }

  const points = anchors.filter(anchor => anchor.period === period)
  if (!points.length) return { reason: `Add a sync anchor for period ${period}.` }
  const next = points.findIndex(anchor => anchor.clockRemainingMs <= clock)
  if (next >= 0 && points[next].clockRemainingMs === clock) {
    return { at: points[next].mediaTimeMs / 1000, accuracy: 'exact' }
  }

  // Game time advances as the clock counts down. Between anchors, the video
  // rate also includes stoppages. Outside them, use the nearest segment.
  const interpolated = next > 0
  const first = next < 0 ? Math.max(0, points.length - 2) : Math.max(0, next - 1)
  const earlier = points[first]
  const later = points[first + 1]
  const rate = later
    ? (later.mediaTimeMs - earlier.mediaTimeMs) / (earlier.clockRemainingMs - later.clockRemainingMs)
    : 1
  const at = (earlier.mediaTimeMs + (earlier.clockRemainingMs - clock) * rate) / 1000
  if (!inVideo(at, duration)) return { reason: 'The aligned time is outside the loaded video.' }
  if (!interpolated && anchors.some(anchor =>
    (anchor.period < period && at <= anchor.mediaTimeMs / 1000)
    || (anchor.period > period && at >= anchor.mediaTimeMs / 1000),
  )) {
    return { reason: `Add another sync anchor for period ${period} to keep the estimate within that period.` }
  }
  return { at, accuracy: interpolated ? 'interpolated' : 'estimated' }
}

/** Suggests source-video bounds and a seek point in seconds, before edits. */
export function suggestCut(
  play: PreGamePlay,
  anchors: PreGameAnchor[],
  mediaId: string | null,
  duration: number,
  before: number,
  after: number,
): (MappedTime & { start: number; end: number }) | Unmapped {
  if (!validDuration(duration)) return { reason: 'Load a video to align this play.' }
  if (!Number.isFinite(before) || !Number.isFinite(after) || before < 0 || after < 0) {
    return { reason: 'Enter nonnegative clip padding.' }
  }

  const matchesRecording = Boolean(mediaId?.trim()) && play.mediaId === mediaId
  const directStart = matchesRecording ? play.mediaTimeMs : null
  const directEnd = matchesRecording ? play.endMediaTimeMs : null
  const hasEnd = play.kind === 'shift' || play.endClockRemainingMs != null || play.endMediaTimeMs != null
  const ordered = directStart == null || (hasEnd && directEnd == null) ? orderAnchors(anchors) : []
  const issue = orderedAnchorIssue(ordered, duration)
  if (issue) return { reason: issue }

  const start = mapTime(directStart, play.period, play.clockRemainingMs, ordered, duration,
    play.mediaId && play.mediaTimeMs != null
      ? 'Choose the recording tagged for this play.'
      : 'This play has no game clock or recording time.')
  if ('reason' in start) return start

  let end = start
  if (hasEnd) {
    if (directEnd == null && play.clockRemainingMs != null && play.endClockRemainingMs != null
      && play.endClockRemainingMs > play.clockRemainingMs) {
      return { reason: 'The end clock needs a time in the same period or a recording timestamp.' }
    }
    const mappedEnd = mapTime(directEnd, play.period, play.endClockRemainingMs, ordered, duration,
      play.mediaId && play.endMediaTimeMs != null
        ? 'Choose the recording tagged for this play’s end.'
        : 'This play has no recorded end time.')
    if ('reason' in mappedEnd) return mappedEnd
    if (mappedEnd.at <= start.at) return { reason: 'The mapped end must follow the start.' }
    end = mappedEnd
  }

  const paddedStart = Math.max(0, start.at - before)
  const paddedEnd = Math.min(duration, end.at + after)
  if (paddedEnd - paddedStart < MIN_CLIP_SECONDS) {
    return { reason: 'The clip needs at least 0.1 seconds. Increase the padding.' }
  }
  const accuracy = accuracyRank[end.accuracy] > accuracyRank[start.accuracy] ? end.accuracy : start.accuracy
  return { start: paddedStart, end: paddedEnd, at: start.at, accuracy }
}
