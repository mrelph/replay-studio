import { describe, expect, it } from 'vitest'
import { clampViewport, fitTimelineRange, followTimelineTime, formatTimelineTime, timelinePosition, timelineRange, timelineRuler, timelineTimeAt, zoomViewport } from './timelineViewport'

describe('timeline viewport', () => {
  it('zooms around the playhead and clamps to the media endpoints', () => {
    const full = { start: 0, span: 3600 }
    expect(zoomViewport(full, 3600, 30, 2000, 0.5)).toEqual({ start: 1100, span: 1800 })
    expect(zoomViewport(full, 3600, 30, 3560, 0.5)).toEqual({ start: 1800, span: 1800 })
    expect(zoomViewport(full, 3600, 30, 40, 0.5)).toEqual({ start: 0, span: 1800 })
    expect(zoomViewport(full, 3600, 30, 40, 2)).toEqual(full)
  })

  it('fits a short clip independently of the full video length', () => {
    const view = fitTimelineRange(1800, 1800.5, 3600, 30)
    expect(view.start).toBeCloseTo(1799.95)
    expect(view.span).toBeCloseTo(0.6)
    expect(fitTimelineRange(3599.5, 3600, 3600, 30).start).toBeCloseTo(3599.4)
    expect(zoomViewport(view, 3600, 30, 1800.25, 0.01).span).toBeCloseTo(8 / 30)
  })

  it('keeps different time-based lanes and the pointer on the same scale', () => {
    const view = { start: 40.25, span: 0.5 }
    const rect = { left: 120, width: 800 }
    expect(timelineTimeAt(520, rect, view)).toBe(40.5)
    expect(timelinePosition(40.5, view)).toBe(50)
    expect(timelineTimeAt(-500, rect, view)).toBe(40.25)
    expect(timelineTimeAt(950, rect, view)).toBe(40.75)
    expect(timelineRange(40, 40.5, view)).toEqual({ left: 0, width: 50, showStart: false, showEnd: true })
    expect(timelineRange(40.5, 41, view)).toEqual({ left: 50, width: 50, showStart: true, showEnd: false })
    expect(timelineRange(42, 43, view)).toBeNull()
  })

  it('follows through each edge and limits panning to the video', () => {
    const view = { start: 10, span: 10 }
    expect(followTimelineTime(view, 15, 30)).toBe(view)
    expect(followTimelineTime(view, 21, 30)).toEqual({ start: 19, span: 10 })
    expect(followTimelineTime(view, 9, 30)).toEqual({ start: 1, span: 10 })
    expect(clampViewport({ start: 25, span: 10 }, 30)).toEqual({ start: 20, span: 10 })
  })

  it('places absolute subsecond ruler ticks inside the visible range', () => {
    const view = { start: 60.01, span: 0.35 }
    const ticks = timelineRuler(view, 700)
    expect(ticks[0].time).toBeCloseTo(60.01)
    expect(ticks[ticks.length - 1].time).toBeCloseTo(60.36)
    expect(ticks.filter((tick) => tick.label).map((tick) => tick.label)).toEqual([
      '1:00.05', '1:00.10', '1:00.15', '1:00.20', '1:00.25', '1:00.30', '1:00.35',
    ])
    expect(formatTimelineTime(59.999, 2)).toBe('1:00.00')
  })
})
