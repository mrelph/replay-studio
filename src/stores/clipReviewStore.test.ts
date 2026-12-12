import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useClipStore } from './clipStore'
import { advanceClipReview, clipReviewControls, onClipReviewPlay, onClipReviewSeek, releaseClipReview, startClipReview, stopClipReview } from './clipReviewStore'
import { useVideoStore } from './videoStore'

describe('continuous clip review', () => {
  let video: {
    paused: boolean
    seeking: boolean
    currentTime: number
    pause: ReturnType<typeof vi.fn>
    play: ReturnType<typeof vi.fn>
  }
  let element: HTMLVideoElement
  beforeEach(() => {
    video = {
      paused: true,
      seeking: false,
      currentTime: 0,
      pause: vi.fn(() => { video.paused = true }),
      play: vi.fn(() => { video.paused = false }),
    }
    element = video as unknown as HTMLVideoElement
    useVideoStore.setState({ videoElement: element, duration: 10, inPoint: 2, outPoint: 3, isLooping: true })
    useClipStore.getState().setClips([
      { id: 'short', name: 'First', start: 7, end: 8, tags: [], notes: '', color: '#abcdef' },
      { id: 'early', name: 'Second', start: 1, end: 2, tags: [], notes: '', color: '#abcdef' },
      { id: 'last', name: 'Tail', start: 9, end: 10, tags: [], notes: '', color: '#abcdef' },
    ])
  })

  afterEach(() => {
    releaseClipReview(element)
    useVideoStore.getState().reset()
    useVideoStore.getState().setVideoElement(null)
    useClipStore.getState().setClips([])
  })

  it('follows library order across non-adjacent ranges and skips deleted clips', () => {
    startClipReview(['short', 'last', 'early'])
    expect(video.currentTime).toBe(7)
    expect(video.play).toHaveBeenCalledOnce()
    video.currentTime = 7.8
    expect(advanceClipReview(element)).toBe(false)
    useClipStore.getState().removeClip('last')
    video.currentTime = 8
    expect(advanceClipReview(element)).toBe(true)
    expect(video.currentTime).toBe(1)
    expect(useClipStore.getState().selectedClipId).toBe('early')
    video.currentTime = 2
    expect(advanceClipReview(element)).toBe(true)
    expect(video.pause).toHaveBeenCalledOnce()
    expect(useVideoStore.getState()).toMatchObject({ inPoint: 2, outPoint: 3, isLooping: true })
    onClipReviewPlay(element)
    expect(clipReviewControls(element)).toBe(false)
  })

  it('continues into the next clip when a reviewed range ends at the source end', () => {
    startClipReview(['last', 'early'])
    video.currentTime = 10
    video.paused = true
    expect(advanceClipReview(element, true)).toBe(true)
    expect(video.currentTime).toBe(1)
    expect(video.play).toHaveBeenCalledTimes(2)
  })

  it('waits for a seek to settle and releases control on an outside seek', () => {
    startClipReview(['short', 'early'])
    video.seeking = true
    video.currentTime = 8.2
    expect(advanceClipReview(element)).toBe(false)
    onClipReviewSeek(element)
    expect(clipReviewControls(element)).toBe(false)
    expect(advanceClipReview(element)).toBe(false)
  })

  it('keeps the frame visible when stopped outside the normal Out range', () => {
    startClipReview(['short'])
    video.currentTime = 7.5
    stopClipReview()
    expect(clipReviewControls(element)).toBe(true)
    expect(advanceClipReview(element, true)).toBe(false)
    video.currentTime = 4
    onClipReviewSeek(element)
    expect(clipReviewControls(element)).toBe(false)
  })
})
