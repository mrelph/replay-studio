import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Annotation } from '@/stores/drawingStore'
import type { VoiceClip } from '@/types/voice'
import { timeForFrame } from '@/utils/frames'
import { toast } from '@/components/ui/Toast'
import { useVoiceStore } from '@/stores/voiceStore'
import { clearVoiceAudio, setVoiceAudio, voiceAudioUrl } from './voiceAudio'
import { decodeTakeAudio, playTakeRange } from './takeAudio'
import {
  advanceVoice,
  createFrameLoop,
  createPlayingVoiceDuck,
  crossedHold,
  decodeTakes,
  effectiveHolds,
  hasHoldAhead,
  hasVoiceAhead,
  holdIdAt,
  holdsSkippedOnPlay,
  playVoiceClip,
  takeCarryPosition,
  takeHoldSeconds,
  stopVoice,
  voiceCrossed,
  voiceFrameEnd,
  voiceOnFrame,
  voiceToStart,
  voicesToStart,
  setVoicePlayerFactory,
} from './voicePlayback'

vi.mock('@/components/ui/Toast', () => ({ toast: vi.fn() }))
vi.mock('./takeAudio', () => ({ playTakeRange: vi.fn(), decodeTakeAudio: vi.fn() }))

const fps = 30000 / 1001
const t = timeForFrame(150, fps)

const ann = (id: string, toolType: string, startTime: number, freezeDuration?: number) =>
  ({ id, toolType, startTime, endTime: startTime + 2, layer: 0, freezeDuration }) as unknown as Annotation

const clip = (id: string, startTime: number, duration: number, frozen: boolean): VoiceClip => ({
  id,
  startTime,
  duration,
  frozen,
  mime: 'audio/webm',
})

describe('effectiveHolds', () => {
  it('merges a carrier and a longer frozen voice on one frame', () => {
    const holds = effectiveHolds([ann('arrow-1', 'arrow', t, 1)], [clip('v1', t + 0.2 / fps, 3, true)], fps)
    expect(holds).toHaveLength(1)
    expect(holds[0]).toMatchObject({ time: t, seconds: 3, voiceId: 'v1' })
  })

  it('keeps the carrier length when it is longer than the voice', () => {
    const holds = effectiveHolds([ann('arrow-1', 'arrow', t, 4)], [clip('v1', t, 1.5, true)], fps)
    expect(holds).toEqual([expect.objectContaining({ time: t, seconds: 4, voiceId: 'v1' })])
  })

  it('holds on a voice-only frame at the clip start', () => {
    const holds = effectiveHolds([], [clip('v1', t, 2.5, true)], fps)
    expect(holds).toEqual([expect.objectContaining({ time: t, seconds: 2.5, voiceId: 'v1' })])
  })

  it('leaves carrier-only holds as they are today', () => {
    const later = timeForFrame(300, fps)
    const holds = effectiveHolds(
      [ann('b', 'arrow', later, 2), ann('p', 'path', t), ann('a', 'freeze', t, 1.4), ann('z', 'freeze', t + 5, 0)],
      [],
      fps,
    )
    expect(holds.map(({ time, seconds, voiceId }) => ({ time, seconds, voiceId }))).toEqual([
      { time: later, seconds: 2, voiceId: undefined },
      { time: t, seconds: 1.4, voiceId: undefined },
    ])
  })

  it('uses the voice length on a frame whose freeze was set to 0', () => {
    const holds = effectiveHolds([ann('f', 'freeze', t, 0)], [clip('v1', t, 2, true)], fps)
    expect(holds).toEqual([expect.objectContaining({ time: t, seconds: 2, voiceId: 'v1' })])
  })

  it('ignores playing clips and gives one stable id per frame', () => {
    const a = effectiveHolds([ann('f', 'freeze', t, 1)], [clip('v1', t + 1, 2, false)], fps)
    const b = effectiveHolds([ann('f2', 'freeze', t, 1)], [clip('v2', t, 2, true)], fps)
    expect(a).toHaveLength(1)
    expect(a[0].voiceId).toBeUndefined()
    expect(a[0].id).toBe(b[0].id)
  })
})

describe('voiceCrossed', () => {
  const clips = [clip('frozen', 2, 1, true), clip('a', 2, 1, false), clip('b', 5, 1, false)]

  it('counts a start exactly at curTime', () => {
    expect(voiceCrossed(clips, 1.5, 2)?.id).toBe('a')
  })

  it('does not count a start at prevTime', () => {
    expect(voiceCrossed(clips, 2, 2.4)).toBeUndefined()
  })

  it('never returns frozen clips', () => {
    expect(voiceCrossed([clip('frozen', 2, 1, true)], 1, 3)).toBeUndefined()
  })
})

describe('voiceToStart', () => {
  const after = clip('after', 5.1, 1, false)

  it('starts a crossed clip when no hold fires', () => {
    expect(voiceToStart([after], 4.95, 5.2, null, null)?.id).toBe('after')
  })

  it('waits for the freeze to end when a hold fires before the clip on the same tick', () => {
    expect(voiceToStart([after], 4.95, 5.2, 5, null)).toBeUndefined()
    // After the hold the player resumes from 5.000 and the next tick crosses 5.10 once.
    expect(voiceToStart([after], 5, 5.25, null, null)?.id).toBe('after')
  })

  it('starts a clip before the hold on the same tick', () => {
    expect(voiceToStart([clip('before', 4.98, 1, false)], 4.95, 5.2, 5, null)?.id).toBe('before')
  })

  it('skips the clip already started when playback began on its frame', () => {
    expect(voiceToStart([after], 5.09, 5.3, null, 'after')).toBeUndefined()
  })
})

describe('voicesToStart', () => {
  it('returns every crossed playing clip, earliest first, with voiceToStart\'s rule', () => {
    const clips = [clip('b', 5.2, 1, false), clip('f', 5.05, 1, true), clip('a', 5.1, 1, false), clip('c', 5.4, 1, false)]
    expect(voicesToStart(clips, 5, 5.3, null, null).map((c) => c.id)).toEqual(['a', 'b'])
    expect(voicesToStart(clips, 5, 5.3, 5.15, null).map((c) => c.id)).toEqual(['a'])
    expect(voicesToStart(clips, 5, 5.3, null, 'a').map((c) => c.id)).toEqual(['b'])
  })
})

describe('hasVoiceAhead', () => {
  it('is true only for a playing clip that starts after the time', () => {
    expect(hasVoiceAhead([], 0)).toBe(false)
    expect(hasVoiceAhead([clip('f', 5, 1, true)], 0)).toBe(false)
    expect(hasVoiceAhead([clip('a', 5, 1, false)], 5)).toBe(false)
    expect(hasVoiceAhead([clip('a', 5, 1, false)], 4.99)).toBe(true)
  })
})

describe('voiceFrameEnd', () => {
  const hold = { id: 'hold-1', time: 5, seconds: 2 }

  it('reaches the current time when no hold is pending in between', () => {
    expect(voiceFrameEnd([], new Set(), 4, 5.2)).toBe(5.2)
    expect(voiceFrameEnd([hold], new Set(['hold-1']), 4, 5.2)).toBe(5.2)
    expect(voiceFrameEnd([hold], new Set(), 5.1, 5.2)).toBe(5.2)
  })

  it('stops at a hold timeupdate has not fired yet, the earliest of several', () => {
    const later = { id: 'hold-2', time: 5.1, seconds: 1 }
    expect(voiceFrameEnd([later, hold], new Set(), 4, 5.2)).toBe(5)
    // Parked on the hold: no further until the hold fires.
    expect(voiceFrameEnd([hold], new Set(), 5, 5.2)).toBe(5)
  })
})

describe('advanceVoice', () => {
  const a = clip('a', 5.1, 1, false)

  it('a clip a frame check started is not started again by the next timeupdate', () => {
    // timeupdate at 5.0, frames at 5.05 and 5.117, timeupdate at 5.25.
    let cursor = 5
    const started: string[] = []
    for (const end of [5.05, 5.117, 5.25]) {
      const step = advanceVoice([a], cursor, end, null)
      started.push(...step.start.map((c) => c.id))
      cursor = step.cursor
    }
    expect(started).toEqual(['a'])
    expect(cursor).toBe(5.25)
  })

  it('starts the clip on the frame that crosses it', () => {
    expect(advanceVoice([a], 5.083, 5.117, null).start.map((c) => c.id)).toEqual(['a'])
    expect(advanceVoice([a], 5.05, 5.083, null).start).toEqual([])
  })

  it('never moves back', () => {
    expect(advanceVoice([a], 5.2, 5, null)).toEqual({ start: [], cursor: 5.2, clearSkip: false })
  })

  it('skips the clip started when playback began on its frame, and reports when it is behind', () => {
    expect(advanceVoice([a], 5.09, 5.1, a)).toEqual({ start: [], cursor: 5.1, clearSkip: true })
    expect(advanceVoice([a], 5.08, 5.09, a)).toEqual({ start: [], cursor: 5.09, clearSkip: false })
  })

  it('a hold on the same tick: only clips at or before the hold start, those after start once after it', () => {
    const before = clip('before', 4.98, 1, false)
    const after = clip('after', 5.1, 1, false)
    const tick = advanceVoice([before, after], 4.95, 5, null)
    expect(tick.start.map((c) => c.id)).toEqual(['before'])
    const resumed = advanceVoice([before, after], tick.cursor, 5.25, null)
    expect(resumed.start.map((c) => c.id)).toEqual(['after'])
  })
})

describe('createFrameLoop', () => {
  it('uses requestVideoFrameCallback when the video has it, until onFrame returns false', () => {
    const callbacks: (() => void)[] = []
    const video = {
      requestVideoFrameCallback: vi.fn((cb: () => void) => callbacks.push(cb)),
      cancelVideoFrameCallback: vi.fn(),
    }
    let frames = 0
    const loop = createFrameLoop(video, () => ++frames < 3)
    loop.start()
    loop.start()
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(1)
    while (callbacks.length) callbacks.shift()!()
    expect(frames).toBe(3)
    expect(loop.running).toBe(false)
  })

  it('stop cancels the pending video frame callback', () => {
    const video = { requestVideoFrameCallback: vi.fn(() => 7), cancelVideoFrameCallback: vi.fn() }
    const loop = createFrameLoop(video, () => true)
    loop.start()
    loop.stop()
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7)
    expect(loop.running).toBe(false)
  })

  it('falls back to requestAnimationFrame', () => {
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 3)
    const caf = vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {})
    const loop = createFrameLoop({}, () => true)
    loop.start()
    expect(raf).toHaveBeenCalledTimes(1)
    loop.stop()
    expect(caf).toHaveBeenCalledWith(3)
    raf.mockRestore()
    caf.mockRestore()
  })
})

describe('voiceOnFrame', () => {
  const start = timeForFrame(90, fps) + 0.01

  it('finds a playing clip whose start is on the frame', () => {
    expect(voiceOnFrame([clip('a', start, 1, false)], timeForFrame(90, fps), fps)?.id).toBe('a')
  })

  it('ignores frozen clips and other frames', () => {
    expect(voiceOnFrame([clip('f', start, 1, true)], timeForFrame(90, fps), fps)).toBeUndefined()
    expect(voiceOnFrame([clip('a', start, 1, false)], timeForFrame(91, fps), fps)).toBeUndefined()
  })
})

class FakeAudio extends EventTarget {
  static made: FakeAudio[] = []
  paused = true
  constructor(public src: string) {
    super()
    FakeAudio.made.push(this)
  }
  play() {
    this.paused = false
    return Promise.resolve()
  }
  pause() {
    this.paused = true
  }
}

describe('playVoiceClip', () => {
  const v = (id: string) => clip(id, 0, 1, false)

  beforeEach(() => {
    let n = 0
    URL.createObjectURL = vi.fn(() => `blob:voice-${++n}`)
    URL.revokeObjectURL = vi.fn()
    FakeAudio.made = []
    setVoicePlayerFactory((url) => new FakeAudio(url) as unknown as HTMLAudioElement)
    setVoiceAudio('v1', new Blob(['1']))
    setVoiceAudio('v2', new Blob(['2']))
  })

  afterEach(() => {
    stopVoice()
    setVoicePlayerFactory(null)
    clearVoiceAudio()
  })

  it('plays the clip and stops when asked', () => {
    const onEnd = vi.fn()
    const stop = playVoiceClip(v('v1'), onEnd)
    expect(FakeAudio.made).toHaveLength(1)
    expect(FakeAudio.made[0].src).toBe(voiceAudioUrl('v1'))
    expect(FakeAudio.made[0].paused).toBe(false)
    stop()
    expect(FakeAudio.made[0].paused).toBe(true)
    expect(onEnd).toHaveBeenCalledTimes(1)
    stop()
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('plays one clip at a time', () => {
    const first = vi.fn()
    playVoiceClip(v('v1'), first)
    playVoiceClip(v('v2'))
    expect(FakeAudio.made[0].paused).toBe(true)
    expect(first).toHaveBeenCalledTimes(1)
    expect(FakeAudio.made[1].paused).toBe(false)
  })

  it('reports the natural end, and stopVoice stops the current clip', () => {
    const onEnd = vi.fn()
    playVoiceClip(v('v1'), onEnd)
    FakeAudio.made[0].dispatchEvent(new Event('ended'))
    expect(onEnd).toHaveBeenCalledTimes(1)
    playVoiceClip(v('v2'))
    stopVoice()
    expect(FakeAudio.made[1].paused).toBe(true)
  })

  it('lets playing clips overlap, each ending on its own', () => {
    const first = vi.fn()
    const second = vi.fn()
    playVoiceClip(v('v1'), first, 'play')
    playVoiceClip(v('v2'), second, 'play')
    expect(FakeAudio.made.map((a) => a.paused)).toEqual([false, false])
    FakeAudio.made[0].dispatchEvent(new Event('ended'))
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })

  it('a hold voice or a preview leaves the playing clips sounding; each replaces its own channel only', () => {
    playVoiceClip(v('v1'), undefined, 'play')
    playVoiceClip(v('v2'), undefined, 'hold')
    playVoiceClip(v('v1'), undefined, 'preview')
    expect(FakeAudio.made.map((a) => a.paused)).toEqual([false, false, false])
    playVoiceClip(v('v2'), undefined, 'hold')
    expect(FakeAudio.made.map((a) => a.paused)).toEqual([false, true, false, false])
    playVoiceClip(v('v2'))
    expect(FakeAudio.made.map((a) => a.paused)).toEqual([false, true, true, false, false])
    stopVoice('preview')
    expect(FakeAudio.made[4].paused).toBe(true)
    expect(FakeAudio.made[0].paused).toBe(false)
  })

  it('stopVoice with no channel stops every clip', () => {
    const ends = [vi.fn(), vi.fn(), vi.fn()]
    playVoiceClip(v('v1'), ends[0], 'play')
    playVoiceClip(v('v2'), ends[1], 'play')
    playVoiceClip(v('v1'), ends[2], 'hold')
    stopVoice()
    expect(FakeAudio.made.every((a) => a.paused)).toBe(true)
    ends.forEach((end) => expect(end).toHaveBeenCalledTimes(1))
  })

  it('keeps the game sound ducked while any playing clip sounds', () => {
    const video = { volume: 0.8 }
    const duck = createPlayingVoiceDuck(video, () => 0.8, () => 0.25)
    duck.play(v('v1'))
    duck.play(v('v2'))
    expect(video.volume).toBeCloseTo(0.2, 9)
    FakeAudio.made[0].dispatchEvent(new Event('ended'))
    expect(video.volume).toBeCloseTo(0.2, 9)
    FakeAudio.made[1].dispatchEvent(new Event('ended'))
    expect(video.volume).toBe(0.8)
  })

  it('stopVoice restores the ducked game sound', () => {
    const video = { volume: 1 }
    let volume = 1
    const duck = createPlayingVoiceDuck(video, () => volume, () => 0.25)
    duck.play(v('v1'))
    duck.play(v('v2'))
    volume = 0.5
    duck.volumeChanged()
    expect(video.volume).toBe(0.125)
    stopVoice()
    expect(video.volume).toBe(0.5)
    duck.volumeChanged()
    expect(video.volume).toBe(0.5)
  })

  it('ends at once when the clip has no audio', () => {
    const onEnd = vi.fn()
    playVoiceClip(v('missing'), onEnd)
    expect(FakeAudio.made).toHaveLength(0)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })
})

const piece = (id: string, takeId: string, offset: number, duration: number, frozen = false, startTime = offset, hold?: number): VoiceClip => ({
  id,
  startTime,
  duration,
  frozen,
  mime: 'audio/webm',
  take: hold === undefined ? { id: takeId, offset } : { id: takeId, offset, hold },
})

describe('the hold rule', () => {
  const frameStart = timeForFrame(150, fps)
  const holdTime = frameStart + 0.4 / fps
  const onHold = clip('on', holdTime, 1, false)
  const earlier = clip('earlier', frameStart, 1, false)

  it('voicesToStart and voiceToStart leave a playing clip at the hold time on its frame until after the hold', () => {
    expect(voicesToStart([earlier, onHold], holdTime - 0.5, holdTime + 0.2, holdTime, null, fps).map((c) => c.id)).toEqual(['earlier'])
    expect(voiceToStart([onHold], holdTime - 0.5, holdTime + 0.2, holdTime, null, fps)).toBeUndefined()
    // Without fps, as release 1.
    expect(voicesToStart([earlier, onHold], holdTime - 0.5, holdTime + 0.2, holdTime, null).map((c) => c.id)).toEqual(['earlier', 'on'])
  })

  it('advanceVoice leaves the cursor so the clip starts once playback resumes from the hold', () => {
    const tick = advanceVoice([earlier, onHold], holdTime - 0.5, holdTime, null, fps)
    expect(tick.start.map((c) => c.id)).toEqual(['earlier'])
    expect(tick.cursor).toBeLessThan(holdTime)
    const resumed = advanceVoice([earlier, onHold], tick.cursor, holdTime + 0.25, null, fps)
    expect(resumed.start.map((c) => c.id)).toEqual(['on'])
    expect(advanceVoice([earlier, onHold], resumed.cursor, holdTime + 0.5, null, fps).start).toEqual([])
  })

  it('advanceVoice with no clip waiting on the hold moves the cursor to the end', () => {
    expect(advanceVoice([earlier], holdTime - 0.5, holdTime, null, fps)).toEqual({ start: [earlier], cursor: holdTime, clearSkip: false })
  })

  it('voiceOnFrame skips a playing clip that waits on an untriggered hold of its frame', () => {
    const hold = { id: holdIdAt(holdTime, fps), time: holdTime, seconds: 2 }
    expect(voiceOnFrame([onHold], frameStart, fps, [hold], new Set())).toBeUndefined()
    expect(voiceOnFrame([onHold], frameStart, fps, [hold], new Set([hold.id]))?.id).toBe('on')
    expect(voiceOnFrame([onHold], frameStart, fps)?.id).toBe('on')
    // A hold later in the frame than the clip does not hold it back.
    expect(voiceOnFrame([earlier], frameStart, fps, [hold], new Set())?.id).toBe('earlier')
    // Nor one behind the playhead, which playback from here never fires.
    expect(voiceOnFrame([onHold], holdTime + 0.1 / fps, fps, [hold], new Set())?.id).toBe('on')
  })
})

describe('effectiveHolds with take pieces', () => {
  it('a frozen take piece holds for take.hold, not its duration', () => {
    const holds = effectiveHolds([], [piece('f', 'T', 0, 3, true, t, 1.2)], fps)
    expect(holds).toEqual([expect.objectContaining({ time: t, seconds: 1.2, voiceId: 'f' })])
  })
})

interface FakeRange {
  key: string
  offset: number
  duration: number
  onEnd?: () => void
  pos: number
  stop: ReturnType<typeof vi.fn>
  extend: ReturnType<typeof vi.fn>
}

describe('playVoiceClip with take pieces', () => {
  let ranges: FakeRange[]

  beforeEach(() => {
    ranges = []
    vi.mocked(playTakeRange).mockReset()
    vi.mocked(playTakeRange).mockImplementation((key, offset, duration, onEnd) => {
      const range: FakeRange = {
        key,
        offset,
        duration,
        onEnd,
        pos: offset,
        stop: vi.fn(() => range.onEnd?.()),
        extend: vi.fn(),
      }
      ranges.push(range)
      return { stop: range.stop, extend: range.extend, position: () => range.pos }
    })
    vi.mocked(decodeTakeAudio).mockReset()
    vi.mocked(decodeTakeAudio).mockResolvedValue({} as AudioBuffer)
    vi.mocked(toast).mockClear()
    useVoiceStore.setState({ clips: [] })
  })

  afterEach(() => {
    stopVoice()
    useVoiceStore.setState({ clips: [] })
    clearVoiceAudio()
  })

  it('plays the piece range of its take recording', () => {
    playVoiceClip(piece('p', 'T', 6, 2))
    expect(playTakeRange).toHaveBeenCalledWith('T', 6, 2, expect.any(Function))
  })

  it('extends the sounding source when the next piece begins within the seam tolerance', () => {
    const a = piece('a', 'T', 0, 3)
    const b = piece('b', 'T', 3, 3)
    useVoiceStore.setState({ clips: [a, b] })
    playVoiceClip(a, undefined, 'play')
    ranges[0].pos = 2.9
    playVoiceClip(b, undefined, 'play')
    expect(ranges).toHaveLength(1)
    expect(ranges[0].extend).toHaveBeenCalledWith(6)
    expect(ranges[0].stop).not.toHaveBeenCalled()
  })

  it('restarts at the next piece when the source is further than the tolerance away', () => {
    const a = piece('a', 'T', 0, 3)
    const b = piece('b', 'T', 3, 3)
    useVoiceStore.setState({ clips: [a, b] })
    const aEnd = vi.fn()
    playVoiceClip(a, aEnd, 'play')
    ranges[0].pos = 2.0
    playVoiceClip(b, undefined, 'play')
    expect(ranges[0].stop).toHaveBeenCalled()
    expect(aEnd).toHaveBeenCalledTimes(1)
    expect(ranges).toHaveLength(2)
    expect(ranges[1]).toMatchObject({ key: 'T', offset: 3, duration: 3 })
  })

  it('plays a piece with a contiguous successor 0.25 s past its end; one without stops at its end', () => {
    const a = piece('a', 'T', 0, 3)
    const b = piece('b', 'T', 3, 3)
    useVoiceStore.setState({ clips: [a, b] })
    playVoiceClip(a, undefined, 'play')
    expect(ranges[0].duration).toBeCloseTo(3.25, 9)
    // A late start of b still meets a's source sounding.
    ranges[0].pos = 3.2
    playVoiceClip(b, undefined, 'play')
    expect(ranges).toHaveLength(1)
    expect(ranges[0].extend).toHaveBeenCalledWith(6)
    stopVoice()
    playVoiceClip(b, undefined, 'play')
    expect(ranges[1].duration).toBe(3)
  })

  it('a source already at its scheduled end is not extended: the next piece starts its own', () => {
    const a = piece('a', 'T', 0, 3)
    const b = piece('b', 'T', 3.2, 3)
    useVoiceStore.setState({ clips: [a] })
    playVoiceClip(a, undefined, 'play')
    ranges[0].pos = 3
    playVoiceClip(b, undefined, 'play')
    expect(ranges[0].extend).not.toHaveBeenCalled()
    expect(ranges).toHaveLength(2)
  })

  it('a frozen piece carries on its contiguous predecessor up to 0.6 s late, and restarts later than that', () => {
    const p = piece('p', 'T', 3, 3, false, 2)
    const g = piece('g', 'T', 6, 2, true, 5, 2)
    useVoiceStore.setState({ clips: [p, g] })
    playVoiceClip(p, undefined, 'play')
    ranges[0].pos = 6.4
    expect(takeCarryPosition(g)).toBe(6.4)
    playVoiceClip(g, undefined, 'hold')
    expect(ranges).toHaveLength(1)
    expect(ranges[0].extend).toHaveBeenCalled()
    stopVoice()
    playVoiceClip(p, undefined, 'play')
    ranges[1].pos = 6.7
    expect(takeCarryPosition(g)).toBeNull()
    playVoiceClip(g, undefined, 'hold')
    expect(ranges[1].stop).toHaveBeenCalled()
    expect(ranges[2]).toMatchObject({ offset: 6 })
  })

  it('a run that is not the frozen piece\'s predecessor carries on only within 0.25 s', () => {
    const a = piece('a', 'T', 0, 8, false, 0)
    const g = piece('g', 'T', 6, 2, true, 5, 2)
    useVoiceStore.setState({ clips: [a, g] })
    playVoiceClip(a, undefined, 'play')
    ranges[0].pos = 6.4
    playVoiceClip(g, undefined, 'hold')
    expect(ranges[0].stop).toHaveBeenCalled()
    expect(ranges).toHaveLength(2)
  })

  it('a piece followed by a frozen contiguous successor plays 0.6 s past its end', () => {
    const p = piece('p', 'T', 3, 3, false, 2)
    const g = piece('g', 'T', 6, 2, true, 5, 2)
    useVoiceStore.setState({ clips: [p, g] })
    playVoiceClip(p, undefined, 'play')
    expect(ranges[0].duration).toBeCloseTo(3.6, 9)
  })

  it('a preview plays exactly the piece and leaves the playback run alone', () => {
    const a = piece('a', 'T', 0, 3)
    const b = piece('b', 'T', 3, 3)
    useVoiceStore.setState({ clips: [a, b] })
    playVoiceClip(a, undefined, 'play')
    ranges[0].pos = 2.9
    playVoiceClip(b)
    expect(ranges[0].extend).not.toHaveBeenCalled()
    expect(ranges[0].stop).not.toHaveBeenCalled()
    expect(ranges[1]).toMatchObject({ offset: 3, duration: 3 })
    playVoiceClip(a)
    expect(ranges[1].stop).toHaveBeenCalled()
    expect(ranges[2].duration).toBe(3)
    // Playback never carries on a preview's source.
    stopVoice('play')
    ranges[2].pos = 2.9
    playVoiceClip(b, undefined, 'play')
    expect(ranges[2].extend).not.toHaveBeenCalled()
    expect(ranges).toHaveLength(4)
  })

  it('a piece of another take or a release 1 clip never extends a sounding source', () => {
    const createObjectURL = URL.createObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:voice')
    FakeAudio.made = []
    setVoicePlayerFactory((url) => new FakeAudio(url) as unknown as HTMLAudioElement)
    setVoiceAudio('r1', new Blob(['1']))
    playVoiceClip(piece('a', 'T', 0, 3), undefined, 'play')
    ranges[0].pos = 3
    playVoiceClip(piece('x', 'U', 3, 3), undefined, 'play')
    playVoiceClip(clip('r1', 3, 1, false), undefined, 'play')
    expect(ranges[0].extend).not.toHaveBeenCalled()
    expect(ranges[0].stop).not.toHaveBeenCalled()
    expect(ranges).toHaveLength(2)
    expect(FakeAudio.made).toHaveLength(1)
    setVoicePlayerFactory(null)
    URL.createObjectURL = createObjectURL
  })

  it('a frozen piece on the hold channel carries on into the playing piece; stopping the hold then leaves it sounding', () => {
    const f = piece('f', 'T', 0, 2, true, 5, 2)
    const p = piece('p', 'T', 2, 3, false, 5)
    useVoiceStore.setState({ clips: [f, p] })
    const stopHold = playVoiceClip(f, undefined, 'hold')
    ranges[0].pos = 2
    playVoiceClip(p, undefined, 'play')
    stopHold()
    stopVoice('hold')
    expect(ranges[0].stop).not.toHaveBeenCalled()
    expect(ranges[0].extend).toHaveBeenCalledWith(5)
    stopVoice('play')
    expect(ranges[0].stop).toHaveBeenCalled()
  })

  it('a new hold voice of the same take extends a run without stopping it', () => {
    const p = piece('p', 'T', 0, 3, false, 0)
    const g = piece('g', 'T', 3, 1, true, 3, 1)
    useVoiceStore.setState({ clips: [p, g] })
    playVoiceClip(p, undefined, 'play')
    ranges[0].pos = 3.1
    playVoiceClip(g, undefined, 'hold')
    expect(ranges).toHaveLength(1)
    expect(ranges[0].stop).not.toHaveBeenCalled()
  })

  it('every piece of a run ends when its source ends', () => {
    const a = piece('a', 'T', 0, 3)
    const b = piece('b', 'T', 3, 3)
    useVoiceStore.setState({ clips: [a, b] })
    const ends = [vi.fn(), vi.fn()]
    playVoiceClip(a, ends[0], 'play')
    ranges[0].pos = 3
    playVoiceClip(b, ends[1], 'play')
    expect(ends[0]).not.toHaveBeenCalled()
    ranges[0].onEnd?.()
    ends.forEach((end) => expect(end).toHaveBeenCalledTimes(1))
  })

  it('stopVoice stops take sources', () => {
    playVoiceClip(piece('a', 'T', 0, 3), undefined, 'play')
    playVoiceClip(piece('b', 'U', 0, 1, true, 0, 1), undefined, 'hold')
    stopVoice()
    expect(ranges.every((r) => r.stop.mock.calls.length === 1)).toBe(true)
  })

  it('a piece whose take is not decoded plays nothing; a failed decode toasts once', async () => {
    vi.mocked(playTakeRange).mockReturnValue(null)
    vi.mocked(decodeTakeAudio).mockResolvedValue(null)
    setVoiceAudio('T', new Blob(['t']))
    const onEnd = vi.fn()
    playVoiceClip(piece('a', 'T', 0, 3), onEnd, 'play')
    playVoiceClip(piece('b', 'T', 3, 3), undefined, 'play')
    expect(onEnd).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(toast).toHaveBeenCalledWith('error', "This take's audio could not be read")
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('decodeTakes decodes each take recording once', async () => {
    setVoiceAudio('T', new Blob(['t']))
    setVoiceAudio('r1', new Blob(['r']))
    decodeTakes([piece('a', 'T', 0, 3), piece('b', 'T', 3, 3), clip('r1', 0, 1, false)])
    expect(decodeTakeAudio).toHaveBeenCalledTimes(1)
    expect(vi.mocked(decodeTakeAudio).mock.calls[0][0]).toBe('T')
  })

  it('the duck holds while a take run sounds on the play or hold channel and restores once at its end', () => {
    const f = piece('f', 'T', 0, 2, true, 5, 2)
    const p = piece('p', 'T', 2, 3, false, 5)
    useVoiceStore.setState({ clips: [f, p] })
    let volume = 0.8
    const writes: number[] = []
    const video = {
      get volume() {
        return volume
      },
      set volume(value: number) {
        volume = value
        writes.push(value)
      },
    }
    const duck = createPlayingVoiceDuck(video, () => 0.8, () => 0.25)
    duck.play(f, 'hold')
    expect(video.volume).toBeCloseTo(0.2, 9)
    ranges[0].pos = 2
    duck.play(p)
    expect(ranges).toHaveLength(1)
    expect(video.volume).toBeCloseTo(0.2, 9)
    ranges[0].onEnd?.()
    expect(video.volume).toBe(0.8)
    expect(writes.filter((w) => w === 0.8)).toHaveLength(1)
  })
})

describe('takeHoldSeconds', () => {
  it('shortens a hold by how late the carried sound is, lengthens it when early, clamps at 0', () => {
    expect(takeHoldSeconds(3, 6, 6.4)).toBeCloseTo(2.6, 9)
    expect(takeHoldSeconds(3, 6, 5.9)).toBeCloseTo(3.1, 9)
    expect(takeHoldSeconds(0.3, 6, 6.5)).toBe(0)
  })

  it('a hold that starts a fresh source keeps its length', () => {
    expect(takeHoldSeconds(3, 6, null)).toBe(3)
  })
})

describe('crossedHold', () => {
  const T30 = 30
  const at = (k: number, seconds = 1) => ({ id: `hold-${k}`, time: timeForFrame(k, T30) + 0.00003, seconds })

  // The in-app test's take (t2): frozen pieces on 60, 103, 104 (voice only) and 105 (with the drawing's 1.4 s freeze), and 113.
  const takePieces: VoiceClip[] = (
    [
      [2.0000333333333336, 1.515, true, 0, 1.515],
      [2.0000333333333336, 1.4333333333333333, false, 1.515, null],
      [3.4333666666666667, 1.602666666666667, true, 2.9483333333333333, 1.5693333333333337],
      [3.4667000000000003, 1.0133333333333328, true, 4.551, 0.9799999999999995],
      [3.5000333333333336, 2.7026666666666666, true, 5.564333333333333, 2.7026666666666666],
      [3.5000333333333336, 0.2666666666666657, false, 8.267, null],
      [3.7667, 2.7520000000000007, true, 8.533666666666665, 2.7520000000000007],
      [3.7667, 0.9973333333333336, false, 11.285666666666666, null],
    ] as const
  ).map(([startTime, duration, frozen, offset, hold], i) => ({
    id: `p${i}`, startTime, duration, frozen, mime: 'audio/webm',
    take: hold === null ? { id: 'take', offset } : { id: 'take', offset, hold },
  }))
  const drawing = [ann('rect', 'rectangle', 3.5), ann('freeze', 'freeze', 3.5000333333333336, 1.4)]

  it('fires the earliest crossed hold by time, not the first in list order', () => {
    const holds = effectiveHolds(drawing, takePieces, T30)
    expect(holds[0].id).toBe('hold-105')
    const triggered = new Set(['hold-60'])
    // One 250 ms timeupdate tick from frame 102 to past frame 105.
    expect(crossedHold(holds, triggered, timeForFrame(102, T30), timeForFrame(106, T30))?.id).toBe('hold-103')
    triggered.add('hold-103')
    expect(crossedHold(holds, triggered, holds.find((h) => h.id === 'hold-103')!.time, timeForFrame(106, T30))?.id).toBe('hold-104')
    triggered.add('hold-104')
    expect(crossedHold(holds, triggered, timeForFrame(104, T30), timeForFrame(106, T30))?.id).toBe('hold-105')
  })

  it('skips a hold already fired', () => {
    expect(crossedHold([at(10), at(12)], new Set(['hold-10']), 0, 1)?.id).toBe('hold-12')
    expect(crossedHold([at(10)], new Set(['hold-10']), 0, 1)).toBeUndefined()
  })

  it('fires a hold exactly at prevTime and exactly at curTime', () => {
    const hold = at(10)
    expect(crossedHold([hold], new Set(), hold.time, hold.time + 0.2)).toBe(hold)
    expect(crossedHold([hold], new Set(), hold.time - 0.2, hold.time)).toBe(hold)
  })

  it('fires none when no hold lies in the window', () => {
    expect(crossedHold([], new Set(), 0, 5)).toBeUndefined()
    expect(crossedHold([at(10), at(60)], new Set(), timeForFrame(11, T30), timeForFrame(59, T30))).toBeUndefined()
  })

  it('keeps list order between holds at the same time', () => {
    const a = { id: 'a', time: 1, seconds: 1 }
    const b = { id: 'b', time: 1, seconds: 2 }
    expect(crossedHold([a, b], new Set(), 0, 2)).toBe(a)
  })
})

describe('hasHoldAhead', () => {
  const hold = { id: 'hold-10', time: 10 / 30 + 0.00003, seconds: 1 }

  it('is true while a hold not yet fired lies at or after the time', () => {
    expect(hasHoldAhead([hold], new Set(), 0)).toBe(true)
    expect(hasHoldAhead([hold], new Set(), hold.time)).toBe(true)
  })

  it('is false once it has fired, when it is behind, or with no holds', () => {
    expect(hasHoldAhead([hold], new Set(['hold-10']), 0)).toBe(false)
    expect(hasHoldAhead([hold], new Set(), hold.time + 0.001)).toBe(false)
    expect(hasHoldAhead([], new Set(), 0)).toBe(false)
  })
})

describe('holdsSkippedOnPlay', () => {
  const T30 = 30
  // The in-app test's t2: paused on frame 105 (snapped to 3.5), the drawing's 1.4 s freeze starts a hair later on the same frame.
  const holds = effectiveHolds([ann('freeze', 'freeze', 3.5000333333333336, 1.4), ann('later', 'freeze', timeForFrame(113, T30) + 0.00003, 1)], [], T30)
  const paused = 3.5

  it('during a take, Play from a paused frame skips that frame\'s hold: the first ticks after Play no longer fire it', () => {
    const triggered = new Set<string>()
    expect(crossedHold(holds, triggered, paused, timeForFrame(107, T30))?.id).toBe('hold-105')
    for (const id of holdsSkippedOnPlay(paused, T30, true)) triggered.add(id)
    expect(crossedHold(holds, triggered, paused, timeForFrame(107, T30))).toBeUndefined()
  })

  it('a later frame\'s hold still fires when playback reaches it', () => {
    const triggered = new Set(holdsSkippedOnPlay(paused, T30, true))
    expect(crossedHold(holds, triggered, paused, timeForFrame(114, T30))?.id).toBe('hold-113')
  })

  it('skips nothing outside a take', () => {
    expect(holdsSkippedOnPlay(paused, T30, false)).toEqual([])
  })
})
