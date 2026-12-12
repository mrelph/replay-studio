import { describe, it, expect } from 'vitest'
import type { OutputSegment } from '@/types/clip'
import type { VoiceClip } from '@/types/voice'
import { frameStart, timeForFrame } from '@/utils/frames'
import { buildOutputTimeline, exportSpeedSteps } from './outputTimeline'
import { alignVoiceToCarriers, buildVoiceMix, placeVoice, voiceLimitError, withVoiceFreezes } from './voiceMix'
import { replaceVoiceSection, voiceEditClock } from '@/voice/voiceEditing'

const voice = (id: string, startTime: number, duration: number, frozen: boolean): VoiceClip => ({
  id, startTime, duration, frozen, mime: 'audio/webm',
})

describe('timeline holds from frozen voice clips', () => {
  const carrier = { startTime: 3, freezeDuration: 1, toolType: 'freeze' }

  it('places a re-recorded frozen section in the middle of its original hold', () => {
    const original = voice('original', 3, 3, true)
    const section = replaceVoiceSection(original, 1, 2, original.mime, () => ({ startTime: original.startTime }))
    const clip = { start: 0, end: 10 }
    const { segments } = buildOutputTimeline(clip, withVoiceFreezes([carrier], section.clips, 30), 30)
    expect(segments).toContainEqual({ kind: 'hold', srcTime: 3, duration: 3 })
    const placed = placeVoice(segments, clip, section.clips, 30)
    expect(placed.map(({ outStart, offset, duration }) => [outStart, offset, duration])).toEqual([
      [3, 0, 1], [4, 0, 1], [5, 2, 1],
    ])
    expect(placed[1].key).not.toBe(placed[0].key)
    expect(placed[2].key).toBe(placed[0].key)
  })

  it('locates a playing recording edit inside the hold it crosses', () => {
    const original = voice('moving', 2, 4, false)
    const hold = { startTime: 3, freezeDuration: 2 }
    const timeAt = voiceEditClock(original, { fps: 30, duration: 10 }, [hold], [original], [])
    expect(timeAt(1.5)).toEqual({ startTime: 3, holdOffset: 0.5, holdRemaining: 1.5 })
    const section = replaceVoiceSection(original, 1.5, 2.5, original.mime, timeAt)
    const clip = { start: 0, end: 10 }
    const { segments } = buildOutputTimeline(clip, withVoiceFreezes([hold], section.clips, 30), 30)
    expect(placeVoice(segments, clip, section.clips, 30).map(({ outStart }) => outStart)).toEqual([2, 3.5, 4.5])
  })

  it('a frozen 3 s clip on a frame with a 1 s freeze yields one 3 s hold', () => {
    const entries = withVoiceFreezes([carrier], [voice('v', 3.01, 3, true)], 30)
    const { segments } = buildOutputTimeline({ start: 0, end: 10 }, entries, 30)
    expect(segments).toEqual([
      { kind: 'play', srcStart: 0, srcEnd: 3 },
      { kind: 'hold', srcTime: 3, duration: 3 },
      { kind: 'play', srcStart: 3, srcEnd: 10 },
    ])
  })

  it('a frozen clip with no carrier creates its own hold', () => {
    const { segments } = buildOutputTimeline({ start: 0, end: 10 }, withVoiceFreezes([], [voice('v', 5, 2, true)], 30), 30)
    expect(segments).toContainEqual({ kind: 'hold', srcTime: 5, duration: 2 })
  })

  it('with no voice clips the segments are the same as without voice', () => {
    const annotations = [carrier, { startTime: 6, freezeDuration: 0.5 }]
    const clip = { start: 1, end: 9 }
    expect(buildOutputTimeline(clip, withVoiceFreezes(annotations, [], 30), 30)).toEqual({
      segments: [
        { kind: 'play', srcStart: 1, srcEnd: 3 },
        { kind: 'hold', srcTime: 3, duration: 1 },
        { kind: 'play', srcStart: 3, srcEnd: 6 },
        { kind: 'hold', srcTime: 6, duration: 0.5 },
        { kind: 'play', srcStart: 6, srcEnd: 9 },
      ],
      duration: 9.5,
      frameCount: 285,
    })
  })

  it('aligns to a carrier whose freeze is 0, as the app does', () => {
    const zero = { startTime: 3.02, freezeDuration: 0, toolType: 'freeze' }
    expect(alignVoiceToCarriers([zero], [voice('v', 3.0005, 2, true)], 30)[0].startTime).toBe(3.02)
    const { segments } = buildOutputTimeline({ start: 0, end: 10 }, withVoiceFreezes([zero], [voice('v', 3.0005, 2, true)], 30), 30)
    expect(segments).toContainEqual({ kind: 'hold', srcTime: 3.02, duration: 2 })
  })

  it.each([
    ['the frame start', 2],
    ['the frame seek time', timeForFrame(60, 30)],
  ])('a frozen clip at %s on the in-point\'s own frame is held and placed', (_name, startTime) => {
    const clip = { start: 2.01, end: 5 }
    const frozen = [voice('v', startTime, 1.5, true)]
    const { segments } = buildOutputTimeline(clip, withVoiceFreezes([], frozen, 30), 30)
    expect(segments[0]).toEqual({ kind: 'hold', srcTime: 2.01, duration: 1.5 })
    expect(placeVoice(segments, clip, frozen, 30)).toEqual([{ id: 'v', key: 'v', offset: 0, take: false, outStart: 0, duration: 1.5, duck: false }])
    expect(voiceLimitError(clip, Array.from({ length: 41 }, () => frozen[0]), 30)).not.toBeNull()
  })

  it('a frozen clip on the out-point\'s frame is left out', () => {
    const clip = { start: 0, end: 5.01 }
    const frozen = [voice('v', 5, 1, true)]
    const { segments } = buildOutputTimeline(clip, withVoiceFreezes([], frozen, 30), 30)
    expect(segments).toEqual([{ kind: 'play', srcStart: 0, srcEnd: 5.01 }])
    expect(placeVoice(segments, clip, frozen, 30)).toEqual([])
  })

  describe('voice on the in-point\'s and out-point\'s frames', () => {
    const carrierAt = (startTime: number, freezeDuration: number) => ({ startTime, freezeDuration, toolType: 'freeze' })
    const run = (clip: { start: number; end: number }, annotations: ReturnType<typeof carrierAt>[], frozen: VoiceClip[]) => {
      const { segments } = buildOutputTimeline(clip, withVoiceFreezes(annotations, frozen, 30), 30)
      return { segments, placed: placeVoice(segments, clip, alignVoiceToCarriers(annotations, frozen, 30), 30) }
    }

    it('in-point frame, carrier just below the in-point: one hold of the longer of the two, with the voice', () => {
      const clip = { start: 2.01, end: 5 }
      const { segments, placed } = run(clip, [carrierAt(timeForFrame(60, 30), 3)], [voice('v', 2, 1, true)])
      expect(segments[0]).toEqual({ kind: 'hold', srcTime: 2.01, duration: 3 })
      expect(segments.filter((s) => s.kind === 'hold')).toHaveLength(1)
      expect(placed).toEqual([{ id: 'v', key: 'v', offset: 0, take: false, outStart: 0, duration: 1, duck: false }])
    })

    it('in-point frame, no carrier: the voice holds there', () => {
      const clip = { start: 2.01, end: 5 }
      const { segments, placed } = run(clip, [], [voice('v', 2, 1, true)])
      expect(segments[0]).toEqual({ kind: 'hold', srcTime: 2.01, duration: 1 })
      expect(placed.map((p) => p.outStart)).toEqual([0])
    })

    it('out-point frame, carrier inside the clip: the carrier\'s hold plays the voice', () => {
      const clip = { start: 0, end: 5.01 }
      const carrierTime = timeForFrame(150, 30)
      const { segments, placed } = run(clip, [carrierAt(carrierTime, 0.5)], [voice('v', 5, 1, true)])
      expect(segments).toContainEqual({ kind: 'hold', srcTime: carrierTime, duration: 1 })
      expect(placed).toEqual([{ id: 'v', key: 'v', offset: 0, take: false, outStart: carrierTime, duration: 1, duck: false }])
    })

    it('out-point frame, no carrier: left out', () => {
      const clip = { start: 0, end: 5.01 }
      const { segments, placed } = run(clip, [], [voice('v', 5, 1, true)])
      expect(segments).toEqual([{ kind: 'play', srcStart: 0, srcEnd: 5.01 }])
      expect(placed).toEqual([])
    })
  })

  it('moves only frozen clips onto their frame\'s carrier', () => {
    const clips = [voice('a', 3.01, 2, true), voice('b', 3.01, 2, false), voice('c', 7, 2, true)]
    expect(alignVoiceToCarriers([carrier], clips, 30).map((c) => c.startTime)).toEqual([3, 3.01, 7])
  })
})

describe('placeVoice', () => {
  it('puts a frozen clip at the start of its hold', () => {
    const { segments } = buildOutputTimeline(
      { start: 0, end: 10 },
      withVoiceFreezes([{ startTime: 2, freezeDuration: 1 }], [voice('v', 4, 2, true)], 30),
      30,
    )
    expect(placeVoice(segments, { start: 0, end: 10 }, [voice('v', 4, 2, true)], 30)).toEqual([
      { id: 'v', key: 'v', offset: 0, take: false, outStart: 5, duration: 2, duck: false },
    ])
  })

  it('finds the hold by frame, not by exact time', () => {
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 2 },
      { kind: 'hold', srcTime: 2, duration: 1.5 },
      { kind: 'play', srcStart: 2, srcEnd: 4 },
    ]
    expect(placeVoice(segments, { start: 0, end: 4 }, [voice('v', 2.02, 1, true)], 30)[0].outStart).toBe(2)
  })

  it('prefers the hold whose srcTime equals the voice start when two holds share a frame', () => {
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 3.001 },
      { kind: 'hold', srcTime: 3.001, duration: 1 },
      { kind: 'hold', srcTime: 3.02, duration: 2 },
      { kind: 'play', srcStart: 3.02, srcEnd: 5 },
    ]
    expect(placeVoice(segments, { start: 0, end: 5 }, [voice('v', 3.02, 1, true)], 30)[0].outStart).toBeCloseTo(4.001, 6)
  })

  it('places a playing clip after the holds before it', () => {
    const { segments } = buildOutputTimeline({ start: 2, end: 10 }, [{ startTime: 3, freezeDuration: 2 }], 30)
    expect(placeVoice(segments, { start: 2, end: 10 }, [voice('v', 4, 1, false)], 30)).toEqual([
      { id: 'v', key: 'v', offset: 0, take: false, outStart: 4, duration: 1, duck: true },
    ])
  })

  it('doubles the source offset inside a 0.5x segment', () => {
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 2 },
      { kind: 'play', srcStart: 2, srcEnd: 4, speed: 0.5 },
      { kind: 'play', srcStart: 4, srcEnd: 10 },
    ]
    expect(placeVoice(segments, { start: 0, end: 10 }, [voice('v', 3, 1, false)], 30)[0].outStart).toBe(4)
  })

  it('leaves out clips starting before the clip or at its end', () => {
    const clip = { start: 2, end: 6 }
    const { segments } = buildOutputTimeline(clip, [], 30)
    const placed = placeVoice(segments, clip, [voice('early', 1.9, 1, false), voice('end', 6, 1, false), voice('in', 2, 1, false)], 30)
    expect(placed.map((p) => p.id)).toEqual(['in'])
  })

  it('cuts the duration at the output end and drops a clip left too short', () => {
    const clip = { start: 0, end: 5 }
    const { segments } = buildOutputTimeline(clip, [], 30)
    const placed = placeVoice(segments, clip, [voice('cut', 4, 3, false), voice('short', 4.97, 1, false)], 30)
    expect(placed).toHaveLength(1)
    expect(placed[0].id).toBe('cut')
    expect(placed[0].duration).toBeCloseTo(1, 9)
  })
})

describe('voiceLimitError', () => {
  it('allows 40 clips in a clip and refuses 41', () => {
    const clips = (n: number) => Array.from({ length: n }, (_, i) => voice(`v${i}`, i * 0.5, 0.4, false))
    expect(voiceLimitError({ start: 0, end: 30 }, clips(40), 30)).toBeNull()
    expect(voiceLimitError({ start: 0, end: 30 }, clips(41), 30)).toBe('Too many voice clips in this clip (max 40)')
    expect(voiceLimitError({ start: 25, end: 30 }, clips(41), 30)).toBeNull()
  })
})

describe('buildVoiceMix', () => {
  // jsdom's Blob has no arrayBuffer().
  const blob = { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as unknown as Blob

  it('is undefined when no placement has audio', async () => {
    expect(await buildVoiceMix([], 'low')).toBeUndefined()
    expect(await buildVoiceMix([{ id: 'x', key: 'x', offset: 0, take: false, outStart: 0, duration: 1, duck: true }], 'low', () => undefined)).toBeUndefined()
  })

  it('joins duck windows closer than 0.3 s and keeps wider gaps apart', async () => {
    const mix = (b: number) =>
      buildVoiceMix(
        [
          { id: 'a', key: 'a', offset: 0, take: false, outStart: 1, duration: 1, duck: true },
          { id: 'b', key: 'b', offset: 0, take: false, outStart: b, duration: 3 - b, duck: true },
        ],
        'low',
        () => blob,
      )
    expect((await mix(2.1))?.duckWindows).toEqual([{ start: 1, end: 3 }])
    expect((await mix(2.5))?.duckWindows).toEqual([{ start: 1, end: 2 }, { start: 2.5, end: 3 }])
  })

  it('carries the audio bytes and ducks only under playing clips', async () => {
    const mix = await buildVoiceMix(
      [
        { id: 'a', key: 'a', offset: 0, take: false, outStart: 1, duration: 2, duck: true },
        { id: 'b', key: 'b', offset: 0, take: false, outStart: 5, duration: 1, duck: false },
        { id: 'c', key: 'c', offset: 0, take: false, outStart: 2.5, duration: 1, duck: true },
      ],
      'low',
      () => blob,
    )
    expect(mix?.recordings.map((r) => Array.from(r))).toEqual([[1, 2, 3], [1, 2, 3], [1, 2, 3]])
    expect(mix?.tracks).toEqual([
      { recording: 0, offset: 0, outStart: 1, duration: 2, exact: false },
      { recording: 1, offset: 0, outStart: 5, duration: 1, exact: false },
      { recording: 2, offset: 0, outStart: 2.5, duration: 1, exact: false },
    ])
    expect(mix?.duckWindows).toEqual([{ start: 1, end: 3.5 }])
    expect(mix?.duckGain).toBe(0.25)
    expect((await buildVoiceMix([{ id: 'a', key: 'a', offset: 0, take: false, outStart: 0, duration: 1, duck: true }], 'off', () => blob))?.duckGain).toBe(0)
  })
})

describe('takes', () => {
  const piece = (id: string, startTime: number, duration: number, frozen: boolean, offset: number, hold?: number, takeId = 'T'): VoiceClip => ({
    id, startTime, duration, frozen, mime: 'audio/webm', take: hold === undefined ? { id: takeId, offset } : { id: takeId, offset, hold },
  })
  // Task 3's first case: hold on 2.0 for 3 s, play 2.0 to 5.0, hold on 5.0 for 2 s.
  const unedited = () => [piece('p0', 2, 3, true, 0, 3), piece('p1', 2, 3, false, 3), piece('p2', 5, 2, true, 6, 2)]
  const blob = { arrayBuffer: async () => new Uint8Array([9, 9]).buffer } as unknown as Blob
  const place = (
    clip: { start: number; end: number },
    annotations: { startTime: number; freezeDuration: number; toolType?: string }[],
    pieces: VoiceClip[],
    speedRegions: { start: number; end: number; speed: number }[] = [],
  ) => {
    const aligned = alignVoiceToCarriers(annotations, pieces, 30)
    const speedSteps = exportSpeedSteps(speedRegions, { duration: 20, fps: 30 })
    const freezes = withVoiceFreezes(annotations, aligned, 30)
    const { segments } = buildOutputTimeline(clip, freezes, 30, speedSteps, 30)
    return placeVoice(segments, clip, aligned, 30, { freezes, speedSteps })
  }
  const mixOf = async (placements: ReturnType<typeof placeVoice>) => {
    const keys: string[] = []
    const mix = await buildVoiceMix(placements, 'low', (key) => {
      keys.push(key)
      return blob
    })
    return { mix, keys }
  }

  it('holds a frozen take piece for its hold, not its audio length', () => {
    const p = piece('p', 3, 2.033, true, 0, 2)
    expect(buildOutputTimeline({ start: 0, end: 10 }, withVoiceFreezes([], [p], 30), 30).segments).toContainEqual({ kind: 'hold', srcTime: 3, duration: 2 })
    const carrier = { startTime: 3, freezeDuration: 1, toolType: 'freeze' }
    const aligned = alignVoiceToCarriers([carrier], [p], 30)
    expect(buildOutputTimeline({ start: 0, end: 10 }, withVoiceFreezes([carrier], aligned, 30), 30).segments).toContainEqual({ kind: 'hold', srcTime: 3, duration: 2 })
  })

  it('places an unedited take at 0, 3 and 6, all ducking', () => {
    const placed = place({ start: 2, end: 10 }, [], unedited())
    expect(placed.map((p) => [p.key, p.offset, p.take, p.outStart, p.duration, p.duck])).toEqual([
      ['T', 0, true, 0, 3, true],
      ['T', 3, true, 3, 3, true],
      ['T', 6, true, 6, 2, true],
    ])
  })

  it('places the playing piece on a held frame at the end of that hold when the carrier has another startTime', () => {
    const placed = place({ start: 2, end: 10 }, [{ startTime: 2.02, freezeDuration: 1, toolType: 'freeze' }], unedited())
    expect(placed[0].outStart).toBeCloseTo(0.02, 9)
    expect(placed[1].outStart).toBeCloseTo(3.02, 9)
  })

  it('keeps the playing piece of a take held on the in point\'s own frame', () => {
    const placed = place({ start: 2.01, end: 10 }, [], unedited())
    expect(placed.map((p) => p.id)).toEqual(['p0', 'p1', 'p2'])
    expect(placed[1].outStart).toBeCloseTo(3, 9)
  })

  it('starts a playing take piece on the in point\'s frame at the in point when the frame has no hold', () => {
    const placed = place({ start: 2.01, end: 10 }, [], [piece('p', 2, 1, false, 0.5)])
    expect(placed).toHaveLength(1)
    expect(placed[0].outStart).toBe(0)
    expect(placed[0].offset).toBeCloseTo(0.51, 9)
    expect(placed[0].duration).toBeCloseTo(0.99, 9)
  })

  describe('seams off the frame start', () => {
    const T = (k: number) => timeForFrame(k, 30)
    // play from frame 30 to a stop on frame 60, hold 1 s, play to a stop on frame 90, hold 1 s.
    const stepped = () => [
      piece('a', T(30), T(60) - T(30), false, 0),
      piece('b', T(60), 1, true, T(60) - T(30), 1),
      piece('c', T(60), T(90) - T(60), false, T(60) - T(30) + 1),
      piece('d', T(90), 1, true, T(90) - T(30) + 1, 1),
    ]
    const drawn = [{ startTime: frameStart(60, 30), freezeDuration: 0.5, toolType: 'freeze' }]

    it('keeps a take with a drawn-on pause as one run and one duck window', async () => {
      const placed = place({ start: 0, end: 10 }, drawn, stepped())
      expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd'])
      const { mix } = await mixOf(placed)
      expect(mix?.tracks).toHaveLength(1)
      expect(mix?.tracks[0]).toMatchObject({ recording: 0, offset: 0, outStart: T(30), exact: true })
      expect(mix?.tracks[0].duration).toBeCloseTo(4, 9)
      expect(mix?.duckWindows).toHaveLength(1)
    })

    it('keeps it one run with a speed region elsewhere in the clip', async () => {
      const { mix } = await mixOf(place({ start: 0, end: 10 }, drawn, stepped(), [{ start: 7, end: 9, speed: 0.5 }]))
      expect(mix?.tracks).toHaveLength(1)
      expect(mix?.tracks[0].duration).toBeCloseTo(4, 9)
    })

    it('splits where the output misses by more than half a frame', async () => {
      const placement = (id: string, offset: number, outStart: number) => ({ id, key: 'T', offset, take: true, outStart, duration: 1, duck: true, fps: 30 })
      expect((await mixOf([placement('a', 0, 0), placement('b', 1, 1 + 0.4 / 30)])).mix?.tracks).toHaveLength(1)
      expect((await mixOf([placement('a', 0, 0), placement('b', 1, 1 + 0.6 / 30)])).mix?.tracks).toHaveLength(2)
      expect((await mixOf([placement('a', 0, 0), placement('b', 1, 1 - 0.6 / 30)])).mix?.tracks).toHaveLength(2)
    })
  })

  it('places a 0.03 s take piece but still drops a 0.03 s release 1 clip', () => {
    const placed = place({ start: 0, end: 10 }, [], [piece('t', 3, 0.03, false, 0), voice('r', 4, 0.03, false)])
    expect(placed.map((p) => p.id)).toEqual(['t'])
    expect(placed[0].duration).toBeCloseTo(0.03, 9)
  })

  it('joins an unedited take into one exact track and one duck window, sending the recording once', async () => {
    const { mix, keys } = await mixOf(place({ start: 2, end: 10 }, [], unedited()))
    expect(keys).toEqual(['T'])
    expect(mix?.recordings).toHaveLength(1)
    expect(mix?.tracks).toEqual([{ recording: 0, offset: 0, outStart: 0, duration: 8, exact: true }])
    expect(mix?.duckWindows).toEqual([{ start: 0, end: 8 }])
  })

  it('splits the take in two runs where a freeze inside the playing piece holds the picture', async () => {
    const { mix } = await mixOf(place({ start: 2, end: 10 }, [{ startTime: 4, freezeDuration: 1 }], unedited()))
    expect(mix?.tracks).toEqual([
      { recording: 0, offset: 0, outStart: 0, duration: 6, exact: true },
      { recording: 0, offset: 6, outStart: 7, duration: 2, exact: true },
    ])
  })

  it('never plays a deleted middle piece', async () => {
    const [first, , last] = unedited()
    const { mix } = await mixOf(place({ start: 2, end: 10 }, [], [first, last]))
    expect(mix?.tracks).toEqual([
      { recording: 0, offset: 0, outStart: 0, duration: 3, exact: true },
      { recording: 0, offset: 6, outStart: 6, duration: 2, exact: true },
    ])
    for (const t of mix!.tracks) expect(t.offset >= 6 || t.offset + t.duration <= 3).toBe(true)
  })

  it('trims a piece running past the in point and cuts the run at the output end', async () => {
    const pieces = [piece('a', 1, 1, false, 0), piece('b', 2, 3, true, 1, 3), piece('c', 2, 3, false, 4), piece('d', 5, 2, true, 7, 2)]
    const placed = place({ start: 1.5, end: 4 }, [], pieces)
    expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    const { mix } = await mixOf(placed)
    expect(mix?.tracks).toHaveLength(1)
    expect(mix?.tracks[0]).toMatchObject({ recording: 0, offset: 0.5, outStart: 0, exact: true })
    expect(mix?.tracks[0].duration).toBeCloseTo(5.5, 9)
  })

  describe('a playing piece that starts before the in point', () => {
    const only = (placed: ReturnType<typeof placeVoice>) => placed.map((p) => ({ id: p.id, outStart: p.outStart, offset: +p.offset.toFixed(9), duration: +p.duration.toFixed(9) }))

    it('starts at the in point with the audio the full export plays there', () => {
      expect(only(place({ start: 2.5, end: 10 }, [], [piece('a', 1, 3, false, 0.25)]))).toEqual([{ id: 'a', outStart: 0, offset: 1.75, duration: 1.5 }])
    })

    it('counts an existing freeze between its start and the in point', () => {
      expect(only(place({ start: 2.5, end: 10 }, [{ startTime: 2, freezeDuration: 2 }], [piece('a', 1, 6, false, 0)]))).toEqual([{ id: 'a', outStart: 0, offset: 3.5, duration: 2.5 }])
    })

    it('counts the slowed time inside a 0.5x region', () => {
      expect(only(place({ start: 2.5, end: 10 }, [], [piece('a', 1, 5, false, 0)], [{ start: 0, end: 5, speed: 0.5 }]))).toEqual([{ id: 'a', outStart: 0, offset: 3, duration: 2 }])
    })

    it('is dropped when its audio ends before the in point', () => {
      expect(place({ start: 2.5, end: 10 }, [], [piece('a', 1, 1.5, false, 0), piece('b', 1, 1, false, 2)])).toEqual([])
    })

    it('joins the next piece of its take into one run', async () => {
      const pieces = [piece('a', 1, 3, false, 0), piece('b', 4, 2, true, 3, 2), piece('c', 4, 3, false, 5)]
      const { mix } = await mixOf(place({ start: 2.5, end: 10 }, [], pieces))
      expect(mix?.tracks).toHaveLength(1)
      expect(mix?.tracks[0]).toMatchObject({ recording: 0, offset: 1.5, outStart: 0, exact: true })
      expect(mix?.tracks[0].duration).toBeCloseTo(6.5, 9)
    })

    it('still drops a release 1 playing clip that starts before the in point', () => {
      expect(place({ start: 2.5, end: 10 }, [], [voice('r', 1, 3, false)])).toEqual([])
    })

    it('counts its take as a recording in the clip', () => {
      const spanning = Array.from({ length: 41 }, (_, i) => piece(`s${i}`, 0, 10, false, 0, undefined, `S${i}`))
      const freezes = withVoiceFreezes([], spanning, 30)
      expect(voiceLimitError({ start: 1, end: 5 }, spanning, 30)).toBeNull()
      expect(voiceLimitError({ start: 1, end: 5 }, spanning, 30, { freezes })).toBe('Too many voice clips in this clip (max 40)')
    })
  })

  it('keeps two takes in separate recordings and release 1 clips in their own', async () => {
    const placed = place({ start: 0, end: 20 }, [], [voice('r', 1, 1, false), piece('x', 3, 1, false, 0, undefined, 'A'), piece('y', 6, 1, false, 0, undefined, 'B'), piece('z', 7, 1, false, 1, undefined, 'A')])
    const { mix, keys } = await mixOf(placed)
    expect(keys).toEqual(['r', 'A', 'B'])
    expect(mix?.tracks.map((t) => [t.recording, t.offset, t.outStart, t.exact])).toEqual([
      [0, 0, 1, false],
      [1, 0, 3, true],
      [2, 0, 6, true],
      [1, 1, 7, true],
    ])
  })

  describe('voiceLimitError', () => {
    const takes = (n: number) => Array.from({ length: n }, (_, i) => piece(`p${i}`, i * 0.5, 0.4, false, 0, undefined, `T${i}`))
    const pieces = (n: number) => Array.from({ length: n }, (_, i) => piece(`p${i}`, i * 0.05, 0.05, false, i * 0.05))

    it('counts recordings up to 40 and pieces up to 400', () => {
      expect(voiceLimitError({ start: 0, end: 30 }, takes(41), 30)).toBe('Too many voice clips in this clip (max 40)')
      expect(voiceLimitError({ start: 0, end: 30 }, pieces(401), 30)).toBe('Too many voice pieces in this clip (max 400)')
      const forty = takes(40)
      const many = [...forty, ...pieces(360).map((p) => ({ ...p, take: { ...p.take!, id: 'T0' } }))]
      expect(voiceLimitError({ start: 0, end: 30 }, many, 30)).toBeNull()
    })
  })
})
