import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'
import { useVoiceRecording, beginVoiceRecording, cancelVoiceRecording, setVoiceRecorderFactory } from '@/voice/voiceRecording'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { toggleTake, takeRunning } from '@/voice/takeRecording'
import type { VoiceRecorder } from '@/voice/recorder'

vi.mock('@/components/ui/Toast', () => ({ toast: vi.fn() }))
vi.mock('@/voice/takeRecording', () => ({ toggleTake: vi.fn(), takeRunning: vi.fn(() => false) }))

function Harness() {
  useKeyboardShortcuts()
  return null
}

let root: Root
let container: HTMLDivElement

beforeEach(async () => {
  vi.mocked(toggleTake).mockClear()
  vi.mocked(takeRunning).mockReturnValue(false)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  setVoiceRecorderFactory(async () => ({ stop: async () => null, cancel: vi.fn() }) as unknown as VoiceRecorder)
  const video = Object.assign(new EventTarget(), { paused: false, currentTime: 1 })
  useVideoStore.setState({ videoElement: video as unknown as HTMLVideoElement, fps: 30, reverseRate: 0, slowRecording: null })
  container = document.createElement('div')
  root = createRoot(container)
  await act(async () => root.render(createElement(Harness)))
})

afterEach(async () => {
  cancelVoiceRecording()
  await act(async () => root.unmount())
  setVoiceRecorderFactory(null)
  useVideoStore.setState({ videoElement: null })
})

describe('voice key wiring', () => {
  it('blur and an N keyup leave a button-started recording running', async () => {
    await act(async () => beginVoiceRecording('button'))
    expect(useVoiceRecording.getState().recording).not.toBeNull()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'n' }))
      window.dispatchEvent(new Event('blur'))
    })
    expect(useVoiceRecording.getState().recording).not.toBeNull()
  })

  it('blur ends a key-started recording', async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    })
    expect(useVoiceRecording.getState().recording).not.toBeNull()
    await act(async () => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(useVoiceRecording.getState().recording).toBeNull()
  })

  it('releasing N ends a key-started recording', async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }))
    })
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'n' }))
    })
    expect(useVoiceRecording.getState().recording).toBeNull()
  })
})

describe('take key wiring', () => {
  const key = (type: string, init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent(type, init))

  it('Shift+N toggles a take once, not on a repeat, and starts no short clip', async () => {
    await act(async () => key('keydown', { key: 'N', shiftKey: true }))
    expect(toggleTake).toHaveBeenCalledTimes(1)
    await act(async () => key('keydown', { key: 'N', shiftKey: true, repeat: true }))
    expect(toggleTake).toHaveBeenCalledTimes(1)
    expect(useVoiceRecording.getState().recording).toBeNull()
  })

  it('plain N does not toggle a take', async () => {
    await act(async () => key('keydown', { key: 'n' }))
    expect(toggleTake).not.toHaveBeenCalled()
    expect(useVoiceRecording.getState().recording).not.toBeNull()
  })

  it('plain N does not start a short clip while a take runs', async () => {
    vi.mocked(takeRunning).mockReturnValue(true)
    await act(async () => key('keydown', { key: 'n' }))
    expect(useVoiceRecording.getState().recording).toBeNull()
  })

  it('an N keyup and a window blur do not end a take', async () => {
    vi.mocked(takeRunning).mockReturnValue(true)
    await act(async () => {
      key('keyup', { key: 'N' })
      window.dispatchEvent(new Event('blur'))
    })
    expect(toggleTake).not.toHaveBeenCalled()
  })
})

describe('Delete key', () => {
  async function withSelectedDrawing() {
    const object = {}
    const removeAnnotations = vi.fn()
    const canvas = { getActiveObjects: () => [object] }
    const previous = useDrawingStore.getState()
    await act(async () => {
      useDrawingStore.setState({
        canvas: canvas as never,
        annotations: [{ id: 'a1', object } as unknown as Annotation],
        removeAnnotations,
      })
    })
    return {
      removeAnnotations,
      restore: () => act(async () => {
        useDrawingStore.setState({ canvas: previous.canvas, annotations: previous.annotations, removeAnnotations: previous.removeAnnotations })
      }),
    }
  }

  it.each([
    ['voice clip', () => useVoiceStore.setState({ selectedId: 'v1' })],
    ['speed region', () => useSpeedStore.setState({ selectedId: 's1' })],
  ])('leaves the canvas drawing alone while a %s is selected', async (_what, select) => {
    const { removeAnnotations, restore } = await withSelectedDrawing()
    select()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }))
    })
    await restore()
    useVoiceStore.setState({ selectedId: null })
    useSpeedStore.setState({ selectedId: null })
    expect(removeAnnotations).not.toHaveBeenCalled()
  })

  it('deletes the canvas drawing when no lane item is selected', async () => {
    const { removeAnnotations, restore } = await withSelectedDrawing()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' }))
    })
    await restore()
    expect(removeAnnotations).toHaveBeenCalledWith(['a1'])
  })
})
