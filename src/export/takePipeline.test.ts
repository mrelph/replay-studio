import { describe, it, expect } from 'vitest'
import type { VoiceTrack } from '@/types/clip'
import { frameStart, timeForFrame } from '@/utils/frames'
import { buildTakePieces, playOutSeconds, type TakeLog } from '@/voice/takePieces'
import { buildOutputTimeline, exportSpeedSteps } from './outputTimeline'
import { alignVoiceToCarriers, buildVoiceMix, placeVoice, withVoiceFreezes } from './voiceMix'

type Freeze = { startTime: number; freezeDuration: number; toolType?: string }
type Region = { start: number; end: number; speed: number }

const blob = { arrayBuffer: async () => new Uint8Array([1]).buffer } as unknown as Blob

/** A take's log through the app's piece builder and then the whole export path, as clipRenderer runs it. */
/** The take's tracks, and the output time the export shows the take's first picture at. */
async function exportTake(log: TakeLog, opts: { sourceFps: number; outFps?: number; annotations?: Freeze[]; regions?: Region[] }): Promise<{ tracks: VoiceTrack[]; firstPicture: number }> {
  const { sourceFps, annotations = [], regions = [] } = opts
  const speedSteps = exportSpeedSteps(regions, { duration: 20, fps: sourceFps })
  let n = 0
  const pieces = buildTakePieces(log, (from, to) => playOutSeconds(from, to, annotations, sourceFps, speedSteps), sourceFps, {
    takeId: 'T',
    mime: 'audio/webm',
    newId: () => `p${n++}`,
  })
  const clip = { start: 0, end: 20 }
  const aligned = alignVoiceToCarriers(annotations, pieces, sourceFps)
  const freezes = withVoiceFreezes(annotations, aligned, sourceFps)
  const { segments } = buildOutputTimeline(clip, freezes, opts.outFps ?? sourceFps, speedSteps, sourceFps)
  const mix = await buildVoiceMix(placeVoice(segments, clip, aligned, sourceFps, { freezes, speedSteps }), 'low', () => blob)
  const first = log.startedPlayingAt ?? log.stops[0].time
  const before = freezes.filter((f) => f.startTime < first)
  const firstPicture = buildOutputTimeline({ start: 0, end: first }, before, opts.outFps ?? sourceFps, speedSteps, sourceFps).duration
  return { tracks: mix?.tracks ?? [], firstPicture }
}

/** Within half a source frame of the first picture; the length to the microsecond. */
function expectOneTrack({ tracks, firstPicture }: { tracks: VoiceTrack[]; firstPicture: number }, duration: number) {
  expect(tracks).toHaveLength(1)
  expect(tracks[0].offset).toBe(0)
  expect(tracks[0].exact).toBe(true)
  expect(Math.abs(tracks[0].outStart - firstPicture)).toBeLessThan(0.5 / 60)
  expect(Math.abs(tracks[0].duration - duration)).toBeLessThan(1e-6)
}

describe('a take from its log to the export mix', () => {
  const T = (k: number) => timeForFrame(k, 30)

  it('(a) pause, resume, pause: one exact track', async () => {
    const log: TakeLog = {
      startedPlayingAt: T(60),
      stops: [
        { time: T(90), arrivedAt: 1.02, leftAt: 3, leftByPlay: true },
        { time: T(150), arrivedAt: 5.02, leftAt: 6.5, leftByPlay: false },
      ],
      endedAt: 6.5,
    }
    expectOneTrack(await exportTake(log, { sourceFps: 30 }), 6.5)
  })

  it('(b) crossing an existing freeze while playing: one exact track', async () => {
    const annotations = [{ startTime: frameStart(75, 30), freezeDuration: 1.5, toolType: 'freeze' }]
    const log: TakeLog = {
      startedPlayingAt: T(60),
      stops: [{ time: T(120), arrivedAt: 3.52, leftAt: 5, leftByPlay: true }],
      endedAt: 7,
    }
    expectOneTrack(await exportTake(log, { sourceFps: 30, annotations }), 7)
  })

  it('(c) inside a 0.5x region with one pause: one exact track', async () => {
    const log: TakeLog = {
      startedPlayingAt: T(60),
      stops: [{ time: T(90), arrivedAt: 2.02, leftAt: 3.5, leftByPlay: true }],
      endedAt: 6,
    }
    expectOneTrack(await exportTake(log, { sourceFps: 30, regions: [{ start: 1, end: 10, speed: 0.5 }] }), 6)
  })

  it('(d) stepping forward twice, then playing: one exact track', async () => {
    const log: TakeLog = {
      startedPlayingAt: null,
      stops: [
        { time: T(60), arrivedAt: 0, leftAt: 1.5, leftByPlay: false },
        { time: T(61), arrivedAt: 1.5, leftAt: 2.4, leftByPlay: false },
        { time: T(62), arrivedAt: 2.4, leftAt: 3.5, leftByPlay: true },
      ],
      endedAt: 5,
    }
    expectOneTrack(await exportTake(log, { sourceFps: 30 }), 5)
  })

  it('(e) exported at 30 fps from a 60 fps source, with a pause in a 0.5x region and a freeze crossed: one exact track', async () => {
    const S = (k: number) => timeForFrame(k, 60)
    const annotations = [{ startTime: frameStart(150, 60), freezeDuration: 0.75, toolType: 'freeze' }]
    const log: TakeLog = {
      startedPlayingAt: S(120),
      stops: [
        { time: S(180), arrivedAt: 2.77, leftAt: 4, leftByPlay: true },
        { time: S(270), arrivedAt: 6.52, leftAt: 7.25, leftByPlay: false },
      ],
      endedAt: 7.25,
    }
    expectOneTrack(await exportTake(log, { sourceFps: 60, outFps: 30, annotations, regions: [{ start: 1, end: 4, speed: 0.5 }] }), 7.25)
  })

  it('(f) a drawing freeze on a stop frame longer than the pause: two runs with a silence between', async () => {
    const annotations = [{ startTime: frameStart(90, 30), freezeDuration: 3, toolType: 'freeze' }]
    const log: TakeLog = {
      startedPlayingAt: T(60),
      stops: [{ time: T(90), arrivedAt: 1.02, leftAt: 2, leftByPlay: true }],
      endedAt: 4,
    }
    const { tracks, firstPicture } = await exportTake(log, { sourceFps: 30, annotations })
    expect(tracks).toHaveLength(2)
    expect(tracks[0].offset).toBe(0)
    expect(Math.abs(tracks[0].outStart - firstPicture)).toBeLessThan(0.5 / 60)
    // The pause on frame 90 lasted 1 s of the drawing's 3 s hold: the rest is silence.
    expect(Math.abs(tracks[0].duration - 2)).toBeLessThan(1e-6)
    expect(Math.abs(tracks[1].offset - 2)).toBeLessThan(1e-6)
    expect(tracks[1].outStart).toBeCloseTo(3 + 3, 6)
    expect(Math.abs(tracks[1].duration - 2)).toBeLessThan(1e-6)
  })
})
