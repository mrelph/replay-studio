import { describe, expect, it } from 'vitest'
import type { VoiceClip } from '@/types/voice'
import { buildTakePieces, playOutSeconds, type TakeLog, type TakeStop } from './takePieces'

const FPS = 30
const linear = (a: number, b: number) => b - a

function build(log: TakeLog, playOut: (a: number, b: number) => number = linear): VoiceClip[] {
  let n = 0
  const pieces = buildTakePieces(log, playOut, FPS, { takeId: 'T', mime: 'audio/webm', newId: () => `p${n++}` })
  checkAll(pieces, log.endedAt)
  return pieces
}

function tiles(pieces: VoiceClip[], total: number) {
  expect(pieces.length).toBeGreaterThan(0)
  expect(pieces[0].take!.offset).toBe(0)
  for (let i = 0; i + 1 < pieces.length; i++) {
    expect(Math.abs(pieces[i].take!.offset + pieces[i].duration - pieces[i + 1].take!.offset)).toBeLessThan(1e-9)
  }
  const last = pieces[pieces.length - 1]
  expect(Math.abs(last.take!.offset + last.duration - total)).toBeLessThan(1e-9)
}

function checkAll(pieces: VoiceClip[], total: number) {
  if (pieces.length === 0) return
  tiles(pieces, total)
  for (const p of pieces) {
    expect(p.take!.id).toBe('T')
    expect(p.mime).toBe('audio/webm')
    if (p.frozen) {
      expect(p.take!.hold).toBeGreaterThanOrEqual(0.2)
      expect(p.take!.hold).toBeLessThanOrEqual(p.duration + 1e-9)
    } else {
      expect(p.take!.hold).toBeUndefined()
    }
  }
  expect(new Set(pieces.map((p) => p.id)).size).toBe(pieces.length)
}

const stop = (time: number, arrivedAt: number, leftAt: number, leftByPlay: boolean): TakeStop => ({ time, arrivedAt, leftAt, leftByPlay })
const frame = (i: number) => i / FPS

function shape(p: VoiceClip) {
  return { startTime: p.startTime, frozen: p.frozen, offset: p.take!.offset, duration: p.duration, hold: p.take!.hold }
}

describe('buildTakePieces', () => {
  it('places a stop where the exported picture reaches it, not at the key press', () => {
    const pieces = build({ startedPlayingAt: null, stops: [stop(2.0, 0, 3.0, true), stop(5.0, 6.1, 8.0, false)], endedAt: 8.0 })
    expect(pieces.map(shape)).toEqual([
      { startTime: 2.0, frozen: true, offset: 0, duration: 3, hold: 3 },
      { startTime: 2.0, frozen: false, offset: 3, duration: 3, hold: undefined },
      { startTime: 5.0, frozen: true, offset: 6, duration: 2, hold: 2 },
    ])
  })

  it('makes one playing piece for a take that only played', () => {
    const pieces = build({ startedPlayingAt: 1.0, stops: [], endedAt: 4.0 })
    expect(pieces.map(shape)).toEqual([{ startTime: 1.0, frozen: false, offset: 0, duration: 4, hold: undefined }])
  })

  it('stepping forward adds the step to the earlier frozen piece', () => {
    const t0 = frame(30)
    const pieces = build({ startedPlayingAt: null, stops: [stop(t0, 0, 2, false), stop(frame(31), 2, 3.5, false)], endedAt: 3.5 })
    expect(pieces).toHaveLength(2)
    expect(pieces.every((p) => p.frozen)).toBe(true)
    expect(pieces[0].startTime).toBe(t0)
    expect(pieces[0].take!.offset).toBe(0)
    expect(pieces[0].duration).toBeCloseTo(2 + 1 / 30, 9)
    expect(pieces[0].take!.hold).toBeCloseTo(2, 9)
    expect(pieces[1].startTime).toBe(frame(31))
    expect(pieces[1].take!.offset).toBeCloseTo(2 + 1 / 30, 9)
    expect(pieces[1].duration).toBeCloseTo(1.5 - 1 / 30, 9)
    expect(pieces[1].take!.hold).toBeCloseTo(1.5 - 1 / 30, 9)
  })

  it('a held step key keeps only the stops that were held', () => {
    const stops = [stop(frame(30), 0, 1, false), stop(frame(31), 1, 1.05, false), stop(frame(32), 1.05, 1.1, false), stop(frame(33), 1.1, 2.1, false)]
    const pieces = build({ startedPlayingAt: null, stops, endedAt: 2.1 })
    expect(pieces).toHaveLength(2)
    expect(pieces.every((p) => p.frozen)).toBe(true)
    expect(pieces[1].startTime).toBe(frame(33))
    expect(pieces[1].take!.offset).toBeCloseTo(1 + linear(frame(30), frame(33)), 9)
  })

  it('pause, play and pause again on the same frame is one frozen piece', () => {
    const pieces = build({ startedPlayingAt: null, stops: [stop(2.0, 0, 1.0, true), stop(2.0, 1.02, 3.0, false)], endedAt: 3.0 })
    expect(pieces.map(shape)).toEqual([{ startTime: 2.0, frozen: true, offset: 0, duration: 3, hold: 3 }])
  })

  it('a short pause while playing is played across', () => {
    const pieces = build({ startedPlayingAt: 1.0, stops: [stop(3.0, 2.0, 2.1, true)], endedAt: 5.0 })
    expect(pieces.map(shape)).toEqual([{ startTime: 1.0, frozen: false, offset: 0, duration: 5, hold: undefined }])
  })

  it('folds a stop the export reaches after the coach left it', () => {
    const withFreeze = (a: number, b: number) => (b > a ? b - a + 2 : 0)
    const pieces = build({ startedPlayingAt: null, stops: [stop(frame(30), 0, 2, false), stop(frame(31), 2, 3, false)], endedAt: 3 }, withFreeze)
    expect(pieces).toHaveLength(1)
    expect(pieces[0].frozen).toBe(true)
    expect(pieces[0].take!.hold).toBe(2)
    expect(pieces[0].duration).toBe(3)
  })

  it('saves nothing for a take that is too short', () => {
    expect(build({ startedPlayingAt: 1.0, stops: [], endedAt: 0.2 })).toEqual([])
  })
})

describe('playOutSeconds', () => {
  it('is the source gap with nothing in between', () => {
    expect(playOutSeconds(1, 2, [], FPS)).toBeCloseTo(1, 9)
  })

  it('adds a freeze strictly between the two frames', () => {
    expect(playOutSeconds(1, 2, [{ startTime: 1.5, freezeDuration: 2 }], FPS)).toBeCloseTo(3, 9)
  })

  it('ignores a freeze on the from frame or the to frame', () => {
    expect(playOutSeconds(1, 2, [{ startTime: 1, freezeDuration: 2 }], FPS)).toBeCloseTo(1, 9)
    expect(playOutSeconds(1, 2, [{ startTime: 2, freezeDuration: 2 }], FPS)).toBeCloseTo(1, 9)
  })

  it('stretches by a speed step', () => {
    const steps = [
      { start: 0, end: 1, speed: 1 },
      { start: 1, end: 2, speed: 0.5 },
      { start: 2, end: 10, speed: 1 },
    ]
    expect(playOutSeconds(1, 2, [], FPS, steps)).toBeCloseTo(2, 9)
  })
})
