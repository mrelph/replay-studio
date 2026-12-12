import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fabric } from '@/lib/fabric'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { freezeMarkerAnnotation } from '@/utils/freezeFrame'
import { timeForFrame } from '@/utils/frames'
import TeachingSequence from './TeachingSequence'

vi.mock('@/voice/takeRecording', () => ({ takeRunning: () => false }))

const drawing = (id: string, drawIn: number): Annotation => ({
  id,
  name: id,
  object: new fabric.Line([0, 0, 20, 10]),
  startTime: 3,
  endTime: 5,
  layer: 1,
  toolType: 'line',
  drawIn,
})

describe('TeachingSequence', () => {
  let host: HTMLDivElement
  let root: Root
  let video: HTMLVideoElement
  let interceptPlay: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    video = document.createElement('video')
    vi.spyOn(video, 'pause').mockImplementation(() => {})
    interceptPlay = vi.fn(() => true)
    useVideoStore.setState({ videoElement: video, duration: 20, currentTime: 0, fps: 30, pendingPreview: null, interceptPlay })
    useDrawingStore.setState({ annotations: [drawing('A', 0.35), drawing('B', 0.4), freezeMarkerAnnotation(3, 1.8, true)], canvas: null, isRestoring: false })
    useDrawingStore.getState().syncFrames([3])
    await act(async () => root.render(createElement(TeachingSequence, { time: 3 })))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    useVideoStore.setState({ videoElement: null, interceptPlay: null, pendingPreview: null })
    vi.restoreAllMocks()
  })

  it('edits the actual reveal order and pause from the teaching panel', async () => {
    expect(host.querySelector('li button')?.textContent).toBe('1A')
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Move step 2 earlier"]')?.click())
    expect(host.querySelector('li button')?.textContent).toBe('1B')
    const pause = host.querySelector<HTMLInputElement>('[aria-label="Step 1 pause after, seconds"]')!
    await act(async () => {
      pause.focus()
      pause.value = '1.25'
      pause.blur()
    })
    expect(useDrawingStore.getState().annotations.find((step) => step.id === 'A')?.revealDelay).toBeCloseTo(1.65)
  })

  it('waits for the target frame before invoking the existing playback preview', async () => {
    const preview = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Preview sequence')!
    await act(async () => preview.click())
    expect(video.currentTime).toBe(timeForFrame(90, 30))
    expect(interceptPlay).not.toHaveBeenCalled()
    await act(async () => video.dispatchEvent(new Event('seeked')))
    expect(useVideoStore.getState().pendingPreview).toBe(3)
    expect(interceptPlay).toHaveBeenCalledTimes(1)
  })
})
