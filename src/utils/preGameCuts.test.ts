import { describe, expect, it } from 'vitest'
import type { PreGameAnchor, PreGamePlay } from '@/types/preGame'
import { anchorIssue, suggestCut } from './preGameCuts'

function play(changes: Partial<PreGamePlay> = {}): PreGamePlay {
  return { id: 'play', kind: 'event', label: 'Goal', note: '', playerIds: [], period: 1, clockRemainingMs: 500_000, ...changes }
}

function anchor(period: number, clockRemainingMs: number, mediaTimeMs: number): PreGameAnchor {
  return { period, clockRemainingMs, mediaTimeMs }
}

describe('suggestCut', () => {
  it('uses explicit matching recording time and clamps only the padding', () => {
    const tagged = play({ kind: 'moment', period: null, clockRemainingMs: null, mediaId: 'main', mediaTimeMs: 2810 })
    expect(suggestCut(tagged, [], 'main', 5, 8, 4)).toEqual({ start: 0, end: 5, at: 2.81, accuracy: 'recording' })
    expect(suggestCut({ ...tagged, mediaTimeMs: 5100 }, [], 'main', 5, 8, 4)).toHaveProperty('reason', expect.stringMatching(/outside/))
  })

  it('does not trust timestamps from a different or unidentified recording', () => {
    const tagged = play({ kind: 'moment', period: null, clockRemainingMs: null, mediaId: 'main', mediaTimeMs: 3000 })
    expect(suggestCut(tagged, [], 'other', 10, 2, 2)).toHaveProperty('reason', expect.stringMatching(/recording/))
    expect(suggestCut({ ...tagged, mediaId: null }, [], null, 10, 2, 2)).toHaveProperty('reason')
    expect(suggestCut(play({ mediaId: 'main', mediaTimeMs: 3000 }), [anchor(1, 500_000, 8000)], 'other', 10, 2, 2))
      .toEqual({ start: 6, end: 10, at: 8, accuracy: 'exact' })
  })

  it('uses a matching single anchor exactly or estimates an offset in that period', () => {
    const anchors = [anchor(1, 510_000, 14_000)]
    expect(suggestCut(play({ clockRemainingMs: 510_000 }), anchors, null, 40, 8, 4))
      .toEqual({ start: 6, end: 18, at: 14, accuracy: 'exact' })
    expect(suggestCut(play(), anchors, null, 40, 8, 4)).toEqual({ start: 16, end: 28, at: 24, accuracy: 'estimated' })
    expect(suggestCut(play({ period: 2 }), anchors, null, 40, 8, 4)).toHaveProperty('reason', expect.stringMatching(/period 2/))
  })

  it('interpolates across stoppages and flags estimates beyond the nearest anchor pair', () => {
    const anchors = [anchor(1, 490_000, 40_000), anchor(1, 510_000, 10_000), anchor(1, 480_000, 60_000)]
    expect(suggestCut(play(), anchors, null, 90, 8, 4)).toEqual({ start: 17, end: 29, at: 25, accuracy: 'interpolated' })
    expect(suggestCut(play({ clockRemainingMs: 475_000 }), anchors, null, 90, 8, 4))
      .toEqual({ start: 62, end: 74, at: 70, accuracy: 'estimated' })
    expect(suggestCut(play({ clockRemainingMs: 514_000 }), anchors, null, 90, 8, 4))
      .toEqual({ start: 0, end: 8, at: 4, accuracy: 'estimated' })
  })

  it('rejects an estimated time outside the video or inside a known different period', () => {
    const firstPeriod = anchor(1, 500_000, 20_000)
    const secondPeriod = anchor(2, 500_000, 30_000)
    expect(suggestCut(play({ clockRemainingMs: 525_000 }), [firstPeriod], null, 90, 8, 4))
      .toHaveProperty('reason', expect.stringMatching(/outside/))
    expect(suggestCut(play({ clockRemainingMs: 485_000 }), [firstPeriod, secondPeriod], null, 90, 8, 4))
      .toHaveProperty('reason', expect.stringMatching(/period 1/))
  })

  it('uses both matching recording endpoints for a shift and seeks to the unpadded start', () => {
    const shift = play({ kind: 'shift', mediaId: 'main', mediaTimeMs: 10_000, endMediaTimeMs: 25_000 })
    expect(suggestCut(shift, [], 'main', 40, 4, 2)).toEqual({ start: 6, end: 27, at: 10, accuracy: 'recording' })
    expect(suggestCut(shift, [], 'main', 24, 4, 2)).toHaveProperty('reason', expect.stringMatching(/outside/))
    expect(suggestCut({ ...shift, endMediaTimeMs: 9000 }, [], 'main', 40, 4, 2))
      .toHaveProperty('reason', expect.stringMatching(/must follow/))
  })

  it('maps both end and start clocks and reports the least certain endpoint', () => {
    const anchors = [anchor(1, 500_000, 10_000), anchor(1, 490_000, 25_000)]
    const shift = play({ kind: 'shift', endClockRemainingMs: 480_000 })
    expect(suggestCut(shift, anchors, null, 60, 4, 2)).toEqual({ start: 6, end: 42, at: 10, accuracy: 'estimated' })
    expect(suggestCut({ ...shift, endClockRemainingMs: 490_000 }, anchors, null, 60, 4, 2))
      .toEqual({ start: 6, end: 27, at: 10, accuracy: 'exact' })
    expect(suggestCut({ ...shift, endClockRemainingMs: 510_000 }, anchors, null, 60, 4, 2))
      .toHaveProperty('reason', expect.stringMatching(/end clock/))
    expect(suggestCut({ ...shift, endClockRemainingMs: null }, anchors, null, 60, 4, 2))
      .toHaveProperty('reason', expect.stringMatching(/no recorded end/))
  })

  it('rejects invalid duration, padding, and unusably short bounds', () => {
    const tagged = play({ mediaId: 'main', mediaTimeMs: 5000 })
    expect(suggestCut(tagged, [], 'main', Number.NaN, 5, 5)).toHaveProperty('reason', expect.stringMatching(/Load a video/))
    expect(suggestCut(tagged, [], 'main', 10, -1, 5)).toHaveProperty('reason', expect.stringMatching(/padding/))
    expect(suggestCut(tagged, [], 'main', 10, 0.01, 0.01)).toHaveProperty('reason', expect.stringMatching(/0.1 seconds/))
  })
})

describe('anchorIssue', () => {
  it('accepts valid points in any input order without mutating input', () => {
    const anchors = [anchor(99, 0, 20_000), anchor(1, 200_000, 1000), anchor(0, 0, 0)]
    expect(anchorIssue(anchors, 20)).toBeNull()
    expect(anchors.map(point => point.period)).toEqual([99, 1, 0])
  })

  it('rejects malformed points, duplicate clocks, and media times out of game order', () => {
    const first = anchor(1, 200_000, 10_000)
    expect(anchorIssue([anchor(10, 0, 0)], 20)).toMatch(/valid period/)
    expect(anchorIssue([anchor(1, -1, 0)], 20)).toMatch(/countdown clock/)
    expect(anchorIssue([anchor(1, 0, 20_100)], 20)).toMatch(/within/)
    expect(anchorIssue([first, anchor(1, 200_000, 12_000)], 20)).toMatch(/one sync anchor/)
    expect(anchorIssue([first, anchor(1, 190_000, 9000)], 20)).toMatch(/game order/)
    expect(anchorIssue([first, anchor(2, 200_000, 9000)], 20)).toMatch(/game order/)
  })
})
