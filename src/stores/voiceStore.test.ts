import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest'
import { fabric } from '@/lib/fabric'
import { useVideoStore } from './videoStore'
import { useDrawingStore } from './drawingStore'
import { useSpeedStore } from './speedStore'
import { useVoiceStore } from './voiceStore'
import { getVoiceAudio } from '@/voice/voiceAudio'
import type { VoiceClip } from '@/types/voice'
import { voiceAudioKey } from '@/utils/voiceClips'

const canvases: Array<InstanceType<typeof fabric.Canvas>> = []
const originalGetContext = HTMLCanvasElement.prototype.getContext

beforeAll(() => {
  const mockContext = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop]
      if (prop === 'measureText') return (text: string) => ({ width: (text?.length || 0) * 8 })
      if (prop === 'canvas') return { width: 0, height: 0, getAttribute: () => null, setAttribute: () => undefined }
      if (prop === 'getContextAttributes') return () => ({})
      return () => undefined
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  })
  HTMLCanvasElement.prototype.getContext = (() => mockContext) as unknown as HTMLCanvasElement['getContext']
})
afterAll(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

const clip = (id: string, startTime: number, frozen = true): VoiceClip => ({ id, startTime, duration: 2, frozen, mime: 'audio/webm' })
const blob = (text: string) => new Blob([text], { type: 'audio/webm' })
const ids = () => useVoiceStore.getState().clips.map((c) => c.id)
const undo = () => useDrawingStore.getState().undo()
const redo = () => useDrawingStore.getState().redo()

beforeEach(() => {
  const canvas = new fabric.Canvas(document.createElement('canvas'), { width: 100, height: 100 })
  canvases.push(canvas)
  useVideoStore.setState({ duration: 20, fps: 30 })
  useDrawingStore.setState({ canvas, annotations: [], undoStack: [], redoStack: [], isRestoring: false })
  useSpeedStore.getState().replaceAll([])
  useVoiceStore.getState().replaceAll([])
  localStorage.clear()
})

afterEach(() => {
  canvases.splice(0).forEach((c) => c.dispose())
})

describe('voice store undo', () => {
  it('splits a recording at a shared boundary without copying its audio, and can undo', () => {
    const original = clip('edit-split', 4, false)
    useVoiceStore.getState().add(original, blob('original'))
    useVoiceStore.getState().split(original.id, 0.75)
    const [left, right] = useVoiceStore.getState().clips
    expect(left).toMatchObject({ startTime: 4, duration: 0.75, take: { offset: 0 } })
    expect(right).toMatchObject({ startTime: 4.75, duration: 1.25, take: { offset: 0.75 } })
    expect(voiceAudioKey(left)).toBe(voiceAudioKey(right))
    undo()
    expect(useVoiceStore.getState().clips).toEqual([original])
  })

  it('splits at the source frame shown at that recording offset in slow motion', () => {
    useSpeedStore.getState().place({ id: 'voice-slow', start: 4, end: 8, speed: 0.5 })
    const original = clip('edit-speed', 5, false)
    useVoiceStore.getState().add(original, blob('original'))
    useVoiceStore.getState().split(original.id, 1)
    const [, right] = useVoiceStore.getState().clips
    expect(right).toMatchObject({ startTime: 5.5, duration: 1, take: { offset: 1 } })
  })

  it('trims on the recording clock while keeping a frozen segment on its frame', () => {
    const original = clip('edit-trim', 4)
    useVoiceStore.getState().add(original, blob('original'))
    useVoiceStore.getState().trim(original.id, 0.25, 1.5)
    expect(useVoiceStore.getState().clips).toEqual([
      expect.objectContaining({ startTime: 4, duration: 1.25, take: { id: original.id, offset: 0.25, holdOffset: 0, hold: 1.25 } }),
    ])
  })

  it('replaces just the chosen interval and ignores a result for a stale piece', () => {
    const original = { ...clip('edit-replacement', 4), take: { id: 'editing-take', offset: 3, hold: 2 } }
    const another = { ...clip('edit-another', 8, false), take: { id: 'editing-take', offset: 5 } }
    const originalAudio = blob('original')
    const replacementAudio = blob('replacement')
    useVoiceStore.getState().addTake([original, another], originalAudio)
    useVoiceStore.getState().replaceSection(original, 0.5, 1.25, replacementAudio, original.mime)
    const [first, replaced, last, untouched] = useVoiceStore.getState().clips
    expect([first, replaced, last].map((part) => [part.take?.offset, part.take?.holdOffset, part.duration])).toEqual([
      [3, 0, 0.5], [0, 0.5, 0.75], [4.25, 1.25, 0.75],
    ])
    expect(untouched).toBe(another)
    expect(getVoiceAudio(voiceAudioKey(replaced))).toBe(replacementAudio)
    expect(getVoiceAudio(voiceAudioKey(first))).toBe(originalAudio)
    expect(getVoiceAudio(voiceAudioKey(last))).toBe(originalAudio)
    useVoiceStore.getState().replaceSection(original, 0.5, 1.25, blob('late'), original.mime)
    expect(useVoiceStore.getState().clips).toEqual([first, replaced, last, untouched])
    undo()
    expect(useVoiceStore.getState().clips).toEqual([original, another])
  })

  it('undoes and redoes add, keeping the audio', () => {
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    expect(ids()).toEqual(['a'])
    undo()
    expect(ids()).toEqual([])
    expect(getVoiceAudio('a')).toBeDefined()
    redo()
    expect(ids()).toEqual(['a'])
  })

  it('replaces the frozen clip on the same frame in one undo step', () => {
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    useVoiceStore.getState().add(clip('b', 1.005), blob('b'))
    expect(ids()).toEqual(['b'])
    undo()
    expect(ids()).toEqual(['a'])
  })

  it('removes and restores on undo; unknown id is a no-op', () => {
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    const depth = useDrawingStore.getState().undoStack.length
    useVoiceStore.getState().remove('nope')
    expect(useDrawingStore.getState().undoStack.length).toBe(depth)
    useVoiceStore.getState().remove('a')
    expect(ids()).toEqual([])
    undo()
    expect(ids()).toEqual(['a'])
  })

  it('speed and voice undo steps leave each other alone', () => {
    useSpeedStore.getState().place({ id: 's', start: 2, end: 4, speed: 0.5 })
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    undo()
    expect(useSpeedStore.getState().regions.map((r) => r.id)).toEqual(['s'])
    expect(ids()).toEqual([])
    useSpeedStore.getState().replaceAll([])
    useVoiceStore.getState().add(clip('b', 5), blob('b'))
    useSpeedStore.getState().place({ id: 's2', start: 2, end: 4, speed: 0.5 })
    undo()
    expect(ids()).toEqual(['b'])
    expect(useSpeedStore.getState().regions).toEqual([])
  })

  it('drops a selection that no longer exists after undo', () => {
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    useVoiceStore.getState().select('a')
    undo()
    expect(useVoiceStore.getState().selectedId).toBeNull()
  })

  it('a clip added while an undo is being restored is kept, and undo removes it', async () => {
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    const canvas = useDrawingStore.getState().canvas!
    const load = canvas.loadFromJSON.bind(canvas)
    let finish = () => {}
    canvas.loadFromJSON = ((json: unknown, callback: () => void) => {
      finish = () => load(json, callback)
      return canvas
    }) as never
    undo()
    expect(useDrawingStore.getState().isRestoring).toBe(true)
    useVoiceStore.getState().add(clip('b', 5, false), blob('b'))
    finish()
    canvas.loadFromJSON = load as never
    await Promise.resolve()
    expect(ids()).toEqual(['b'])
    undo()
    expect(ids()).toEqual([])
  })

  it('a clip waiting for a restore is dropped when another project loads first', async () => {
    useVoiceStore.getState().add(clip('a', 1), blob('a'))
    useDrawingStore.setState({ isRestoring: true })
    useVoiceStore.getState().add(clip('b', 5, false), blob('b'))
    useVoiceStore.getState().replaceAll([clip('n', 2)])
    useDrawingStore.setState({ isRestoring: false })
    await Promise.resolve()
    expect(ids()).toEqual(['n'])
  })

  it('replaceAll pushes no history', () => {
    useVoiceStore.getState().replaceAll([clip('a', 1)])
    expect(useDrawingStore.getState().undoStack.length).toBe(0)
  })
})

const piece = (id: string, startTime: number, duration: number, frozen: boolean, offset = 0, hold?: number): VoiceClip => ({
  id,
  startTime,
  duration,
  frozen,
  mime: 'audio/webm',
  take: { id: 'take-1', offset, ...(hold === undefined ? {} : { hold }) },
})
const threePieces = () => [piece('p1', 4, 3, true, 0, 1), piece('p2', 4, 2, false, 1), piece('p3', 9, 2, true, 3, 1)]

describe('voice store takes', () => {
  it('addTake removes overlapped clips, keeps the rest, and undoes in one step', () => {
    const store = useVoiceStore.getState()
    store.replaceAll([
      clip('partial', 3, false),
      clip('frozenIn', 6),
      { ...piece('old', 8, 1, true, 0, 1), take: { id: 'old-take', offset: 0, hold: 1 } },
      { id: 'before', startTime: 1, duration: 1, frozen: false, mime: 'audio/webm' },
      clip('after', 9.5, false),
    ])
    const before = useVoiceStore.getState().clips
    store.addTake(threePieces(), blob('t'))
    expect(ids()).toEqual(['before', 'p1', 'p2', 'p3', 'after'])
    undo()
    expect(useVoiceStore.getState().clips).toEqual(before)
  })

  it('addTake replaces an older frozen clip on the same frame as a frozen piece', () => {
    const store = useVoiceStore.getState()
    store.replaceAll([clip('atEnd', 9.02), clip('atStart', 4.005)])
    store.addTake(threePieces(), blob('t'))
    expect(ids()).toEqual(['p1', 'p2', 'p3'])
    store.replaceAll([clip('atStart', 4.005, true)])
    store.addTake([piece('q1', 4.02, 3, true, 0, 1), piece('q2', 4.02, 2, false, 1)], blob('u'))
    expect(ids()).toEqual(['q1', 'q2'])
  })

  it('addTake removes clips touching the range ends exactly', () => {
    const store = useVoiceStore.getState()
    store.replaceAll([
      { id: 'endsAtStart', startTime: 2, duration: 2, frozen: false, mime: 'audio/webm' },
      { id: 'startsAtEnd', startTime: 9, duration: 2, frozen: false, mime: 'audio/webm' },
      clip('frozenAtEnd', 9),
    ])
    store.addTake(threePieces(), blob('t'))
    expect(ids()).toEqual(['p1', 'p2', 'p3'])
  })

  it('addTake clears the selection when it removes the selected clip', () => {
    const store = useVoiceStore.getState()
    store.replaceAll([clip('mid', 6, false)])
    store.select('mid')
    store.addTake(threePieces(), blob('t'))
    expect(useVoiceStore.getState().selectedId).toBeNull()
    store.select('p1')
    store.addTake([piece('z1', 15, 1, false)], blob('z'))
    expect(useVoiceStore.getState().selectedId).toBe('p1')
  })

  it('redo re-applies an undone take', () => {
    useVoiceStore.getState().addTake(threePieces(), blob('take'))
    undo()
    expect(ids()).toEqual([])
    redo()
    expect(ids()).toEqual(['p1', 'p2', 'p3'])
  })

  it('addTake stores the blob once under the take id', () => {
    useVoiceStore.getState().addTake(threePieces(), blob('take'))
    expect(getVoiceAudio('take-1')).toBeDefined()
    expect(getVoiceAudio('p1')).toBeUndefined()
  })

  it('keeps pieces that share a start time in the order given', () => {
    useVoiceStore.getState().replaceAll([{ id: 'kept', startTime: 20, duration: 1, frozen: false, mime: 'audio/webm' }])
    const pieces = [piece('b', 12, 1, false, 5), piece('a', 12, 1, true, 4, 1), piece('c', 12, 1, false, 6)]
    useVoiceStore.getState().addTake(pieces, blob('take'))
    expect(ids()).toEqual(['b', 'a', 'c', 'kept'])
  })

  it('removing one piece leaves the others and the recording', () => {
    useVoiceStore.getState().addTake(threePieces(), blob('take'))
    useVoiceStore.getState().remove('p2')
    expect(ids()).toEqual(['p1', 'p3'])
    expect(getVoiceAudio('take-1')).toBeDefined()
  })

  it('removeTake removes every piece in one undo step and clears the selection', () => {
    useVoiceStore.getState().addTake(threePieces(), blob('take'))
    useVoiceStore.getState().add(clip('other', 15, false), blob('o'))
    useVoiceStore.getState().select('p2')
    const depth = useDrawingStore.getState().undoStack.length
    useVoiceStore.getState().removeTake('take-1')
    expect(ids()).toEqual(['other'])
    expect(useVoiceStore.getState().selectedId).toBeNull()
    expect(useDrawingStore.getState().undoStack.length).toBe(depth + 1)
    undo()
    expect(ids()).toEqual(['p1', 'p2', 'p3', 'other'])
    expect(getVoiceAudio('take-1')).toBeDefined()
  })

  it('removeTake keeps an unrelated selection and ignores an unknown take', () => {
    useVoiceStore.getState().addTake(threePieces(), blob('take'))
    useVoiceStore.getState().add(clip('other', 15, false), blob('o'))
    useVoiceStore.getState().select('other')
    const depth = useDrawingStore.getState().undoStack.length
    useVoiceStore.getState().removeTake('nope')
    expect(useDrawingStore.getState().undoStack.length).toBe(depth)
    useVoiceStore.getState().removeTake('take-1')
    expect(useVoiceStore.getState().selectedId).toBe('other')
  })

  it('addTake with no pieces does nothing', () => {
    useVoiceStore.getState().addTake([], blob('x'))
    expect(useDrawingStore.getState().undoStack.length).toBe(0)
    expect(ids()).toEqual([])
  })

  it('addTake is dropped when another project loads first', async () => {
    useDrawingStore.setState({ isRestoring: true })
    useVoiceStore.getState().addTake(threePieces(), blob('take'))
    useVoiceStore.getState().replaceAll([clip('n', 2)])
    useDrawingStore.setState({ isRestoring: false })
    await Promise.resolve()
    expect(ids()).toEqual(['n'])
  })
})

describe('duck setting', () => {
  it('persists and does not push history', () => {
    useVoiceStore.getState().setDuck('off')
    expect(localStorage.getItem('replay-studio-voice-duck')).toBe('off')
    expect(useVoiceStore.getState().duck).toBe('off')
    expect(useDrawingStore.getState().undoStack.length).toBe(0)
  })

  it('reads an unknown stored value as low', async () => {
    localStorage.setItem('replay-studio-voice-duck', 'loud')
    vi.resetModules()
    const fresh = await import('./voiceStore')
    expect(fresh.useVoiceStore.getState().duck).toBe('low')
  })
})
