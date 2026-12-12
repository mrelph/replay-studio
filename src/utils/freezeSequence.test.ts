import { describe, it, expect } from 'vitest'
import { sequenceFrame } from './freezeSequence'

describe('sequenceFrame', () => {
  it('staggers delays and sizes the hold', () => {
    const s = sequenceFrame([{ id: 'a', drawIn: 0.35 }, { id: 'b', drawIn: 0.4 }, { id: 't' }, { id: 'c', drawIn: 0.35 }])
    expect(s.delays.get('a')).toBe(0)
    expect(s.delays.get('b')).toBeCloseTo(0.35)
    expect(s.delays.get('t')).toBeCloseTo(0.75)
    expect(s.delays.get('c')).toBeCloseTo(0.9)
    expect(s.hold).toBeCloseTo(2.3)
  })

  it('rounds the hold half up to 0.1', () => {
    expect(sequenceFrame([{ id: 'a', drawIn: 0.35 }]).hold).toBeCloseTo(1.4)
    expect(sequenceFrame([{ id: 't', drawIn: 0 }]).hold).toBeCloseTo(1.2)
  })

  it('treats negative or NaN drawIn as no draw-on', () => {
    expect(sequenceFrame([{ id: 'a', drawIn: -1 }, { id: 'b', drawIn: NaN }]).delays.get('b')).toBeCloseTo(0.15)
  })

  it('returns no delays and hold 0 for empty input', () => {
    const s = sequenceFrame([])
    expect(s.delays.size).toBe(0)
    expect(s.hold).toBe(0)
  })

  it('caps the hold', () => {
    expect(sequenceFrame(Array.from({ length: 200 }, (_, i) => ({ id: String(i), drawIn: 0.4 }))).hold).toBe(30)
  })

  it('applies explicit order, ramp lengths, and pauses before new drawings', () => {
    const sequence = sequenceFrame([
      { id: 'first in creation order', sequenceOrder: 1, drawIn: 0.4, sequencePause: 0.5 },
      { id: 'first to reveal', sequenceOrder: 0, fadeIn: 0.6, sequencePause: 0.1 },
      { id: 'new drawing', drawIn: 0.2 },
    ])
    expect([...sequence.delays.keys()]).toEqual(['first to reveal', 'first in creation order', 'new drawing'])
    expect(sequence.delays.get('first in creation order')).toBeCloseTo(0.7)
    expect(sequence.delays.get('new drawing')).toBeCloseTo(1.6)
    expect(sequence.hold).toBe(2.8)
  })
})
