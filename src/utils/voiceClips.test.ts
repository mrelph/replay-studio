import { describe, it, expect } from 'vitest'
import {
  frameHoldSeconds,
  frozenVoiceAt,
  sanitizeVoiceClips,
  voiceFreezes,
  voiceAudioKey,
  voiceHoldSeconds,
  takeRange,
  MIN_TAKE_HOLD_SECONDS,
  MAX_TAKE_SECONDS,
  DUCK_GAIN,
} from './voiceClips'
import type { VoiceClip } from '@/types/voice'

const clip = (id: string, startTime: number, duration = 2, frozen = true): VoiceClip => ({ id, startTime, duration, frozen, mime: 'audio/webm' })

describe('frozenVoiceAt', () => {
  it('matches by frame index at 30 fps', () => {
    const clips = [clip('a', 1)]
    expect(frozenVoiceAt(clips, 1.01, 30)?.id).toBe('a')
    expect(frozenVoiceAt(clips, 1.05, 30)).toBeUndefined()
  })
  it('ignores non-frozen clips', () => {
    expect(frozenVoiceAt([clip('a', 1, 2, false)], 1, 30)).toBeUndefined()
  })
})

describe('voiceFreezes', () => {
  it('returns only frozen clips', () => {
    expect(voiceFreezes([clip('a', 1, 3), clip('b', 5, 2, false)])).toEqual([{ startTime: 1, freezeDuration: 3 }])
  })
})

describe('frameHoldSeconds', () => {
  it('returns the longer of carrier and voice', () => {
    expect(frameHoldSeconds([{ startTime: 1, freezeDuration: 4 }], [clip('a', 1, 2)], 1, 30)).toBe(4)
    expect(frameHoldSeconds([{ startTime: 1, freezeDuration: 1 }], [clip('a', 1, 2)], 1, 30)).toBe(2)
  })
  it('is 0 with neither', () => {
    expect(frameHoldSeconds([{ startTime: 3 }], [clip('a', 1, 2)], 5, 30)).toBe(0)
    expect(frameHoldSeconds([], [], 1, 30)).toBe(0)
  })
})

describe('sanitizeVoiceClips', () => {
  it('drops malformed entries', () => {
    const good = clip('ok', 1, 2)
    const out = sanitizeVoiceClips([
      good,
      { ...good, id: 'neg', startTime: -1 },
      { ...good, id: 'short', duration: 0.1 },
      { ...good, id: undefined },
      { ...good, id: 'long', duration: 200 },
      null,
    ])
    expect(out).toEqual([good])
  })
  it('returns [] for non-arrays', () => {
    expect(sanitizeVoiceClips('x')).toEqual([])
    expect(sanitizeVoiceClips(undefined)).toEqual([])
  })
})

const piece = (id: string, startTime: number, duration: number, frozen: boolean, take: Partial<NonNullable<VoiceClip['take']>> = {}): VoiceClip => ({
  id,
  startTime,
  duration,
  frozen,
  mime: 'audio/webm',
  take: { id: 'take-1', offset: 0, ...take },
})

describe('take pieces', () => {
  it('exposes the limits', () => {
    expect(MIN_TAKE_HOLD_SECONDS).toBe(0.2)
    expect(MAX_TAKE_SECONDS).toBe(600)
  })

  it('keys audio by take id and falls back to the clip id', () => {
    expect(voiceAudioKey(piece('p', 1, 2, false, { id: 'tk' }))).toBe('tk')
    expect(voiceAudioKey(clip('c', 1))).toBe('c')
  })

  it('holds a frozen piece for its hold and any other clip for its duration', () => {
    expect(voiceHoldSeconds(piece('p', 1, 3, true, { hold: 2.5 }))).toBe(2.5)
    expect(voiceHoldSeconds(piece('p', 1, 3, false))).toBe(3)
    expect(voiceHoldSeconds(clip('c', 1, 2))).toBe(2)
  })

  it('uses the hold for freezes and frame hold', () => {
    const frozen = piece('p', 1, 3, true, { hold: 2.5 })
    expect(voiceFreezes([frozen])).toEqual([{ startTime: 1, freezeDuration: 2.5 }])
    expect(frameHoldSeconds([], [frozen], 1, 30)).toBe(2.5)
  })

  it('takeRange spans the frozen starts and the playing ends', () => {
    const pieces = [
      piece('a', 4, 3, true, { hold: 1 }),
      piece('b', 4, 2, false, { offset: 1 }),
      piece('c', 6, 3, true, { hold: 1, offset: 3 }),
      piece('d', 6, 3, false, { offset: 4 }),
    ]
    expect(takeRange(pieces)).toEqual({ start: 4, end: 9 })
  })

  it('sanitize keeps very short and very long take pieces', () => {
    const short = piece('s', 1, 0.04, false)
    const long = piece('l', 2, 500, false)
    expect(sanitizeVoiceClips([short, long])).toEqual([short, long])
  })

  it('sanitize drops malformed take pieces and still drops a short release 1 clip', () => {
    const ok = piece('ok', 1, 2, true, { hold: 2 })
    const out = sanitizeVoiceClips([
      ok,
      piece('neg', 1, 2, false, { offset: -1 }),
      piece('nan', 1, 2, false, { offset: Number.NaN }),
      piece('inf', 1, 2, false, { offset: Infinity }),
      piece('noid', 1, 2, false, { id: '' }),
      piece('negHold', 1, 2, true, { hold: -0.1 }),
      piece('bigHold', 1, 2, true, { hold: 2.1 }),
      { ...ok, id: 'notTake', take: 'x' },
      clip('rel1', 1, 0.2),
    ])
    expect(out).toEqual([ok])
  })
})

describe('DUCK_GAIN', () => {
  it('has the agreed gains', () => {
    expect(DUCK_GAIN).toEqual({ low: 0.25, off: 0, full: 1 })
  })
})
