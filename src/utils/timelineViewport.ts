export interface TimelineViewport {
  start: number
  span: number
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function clampViewport(view: TimelineViewport, duration: number): TimelineViewport {
  const span = clamp(view.span, 0, duration)
  return { start: clamp(view.start, 0, duration - span), span }
}

export function zoomViewport(view: TimelineViewport, duration: number, fps: number, center: number, factor: number): TimelineViewport {
  const minSpan = Math.min(duration, Math.max(0.1, 8 / fps))
  const span = clamp(view.span * factor, minSpan, duration)
  return clampViewport({ start: center - span / 2, span }, duration)
}

export function fitTimelineRange(start: number, end: number, duration: number, fps: number): TimelineViewport {
  const rangeStart = clamp(start, 0, duration)
  const rangeEnd = clamp(end, rangeStart, duration)
  return zoomViewport({ start: rangeStart, span: rangeEnd - rangeStart }, duration, fps, (rangeStart + rangeEnd) / 2, 1.2)
}

export function timelinePosition(time: number, view: TimelineViewport): number {
  return ((time - view.start) / view.span) * 100
}

export function timelineTimeAt(clientX: number, rect: Pick<DOMRect, 'left' | 'width'>, view: TimelineViewport): number {
  return rect.width > 0 ? view.start + clamp((clientX - rect.left) / rect.width, 0, 1) * view.span : view.start
}

export function isTimelineTimeVisible(time: number, view: TimelineViewport): boolean {
  return time >= view.start && time <= view.start + view.span
}

/** Clip the painted interval while retaining which of the original edges can be edited. */
export function timelineRange(start: number, end: number, view: TimelineViewport) {
  const viewEnd = view.start + view.span
  if (end < view.start || start > viewEnd) return null
  const first = Math.max(view.start, start)
  const last = Math.min(viewEnd, end)
  return {
    left: timelinePosition(first, view),
    width: ((last - first) / view.span) * 100,
    showStart: start >= view.start,
    showEnd: end <= viewEnd,
  }
}

export function followTimelineTime(view: TimelineViewport, time: number, duration: number): TimelineViewport {
  if (isTimelineTimeVisible(time, view)) return view
  // Leave the next part of the timeline visible in the current direction.
  const fraction = time < view.start ? 0.8 : 0.2
  return clampViewport({ start: time - view.span * fraction, span: view.span }, duration)
}

const RULER_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]

export function timelineRuler(view: TimelineViewport, width: number) {
  if (width <= 0 || view.span <= 0) return []
  const target = (view.span * 76) / width
  const major = RULER_STEPS.find((step) => step >= target) ?? Math.ceil(target / 3600) * 3600
  const subdivisions = major / view.span * width >= 75 ? 5 : 1
  const step = major / subdivisions
  const first = Math.ceil(view.start / step - 1e-8)
  const last = Math.floor((view.start + view.span) / step + 1e-8)
  const decimals = major < 0.1 ? 2 : major < 1 ? 1 : 0
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
    const tick = first + index
    const time = tick * step
    return { time, label: tick % subdivisions === 0 ? formatTimelineTime(time, decimals) : null }
  })
}

export function formatTimelineTime(time: number, decimals = 0): string {
  const unitsPerSecond = 10 ** decimals
  const units = Math.round(time * unitsPerSecond)
  const mins = Math.floor(units / (60 * unitsPerSecond))
  const secs = ((units / unitsPerSecond) % 60).toFixed(decimals)
  return `${mins}:${secs.padStart(decimals === 0 ? 2 : decimals + 3, '0')}`
}
