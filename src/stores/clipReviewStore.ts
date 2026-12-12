import { create } from 'zustand'
import { useClipStore } from '@/stores/clipStore'
import { useVideoStore } from '@/stores/videoStore'
import { takeRunning } from '@/voice/takeRecording'
import type { Clip } from '@/types/clip'

interface ClipReview {
  video: HTMLVideoElement
  clipIds: string[]
  index: number
  stoppedAt?: number
}

export const useClipReviewStore = create<{ review: ClipReview | null }>(() => ({ review: null }))

export function cueReviewClip(clip: Clip) {
  if (takeRunning()) return
  const { videoElement: video, duration, reverseRate, shuttleBaseRate, shuttleStop, clearAutoHold, pause, seek } = useVideoStore.getState()
  useClipStore.getState().selectClip(clip.id)
  if (!video || duration <= 0) return
  if (reverseRate > 0 || shuttleBaseRate !== null) shuttleStop()
  else pause()
  clearAutoHold()
  const stoppedAt = Math.min(duration, clip.start)
  useClipReviewStore.setState({ review: { video, clipIds: [clip.id], index: 0, stoppedAt } })
  seek(stoppedAt)
}

export function startClipReview(clipIds: string[]) {
  const { videoElement: video, duration, reverseRate, shuttleBaseRate, shuttleStop, seek, play, clearAutoHold } = useVideoStore.getState()
  const { clips, selectClip } = useClipStore.getState()
  if (!video || duration <= 0 || takeRunning()) return
  const first = clips.find((clip) => clip.id === clipIds[0])
  if (!first || first.start >= duration) return
  if (reverseRate > 0 || shuttleBaseRate !== null) shuttleStop()
  clearAutoHold()
  useClipReviewStore.setState({ review: { video, clipIds, index: 0 } })
  selectClip(first.id)
  seek(first.start)
  play()
}

export function stopClipReview() {
  const { review } = useClipReviewStore.getState()
  if (!review || review.stoppedAt !== undefined) return
  // Keep the review's stopped frame visible even when it is past the user's Out point.
  // A normal seek or the next Play returns the position to the main transport.
  useClipReviewStore.setState({ review: { ...review, stoppedAt: review.video.currentTime } })
  useVideoStore.getState().clearAutoHold()
  if (!review.video.paused) review.video.pause()
}

export function releaseClipReview(video: HTMLVideoElement) {
  if (useClipReviewStore.getState().review?.video === video) useClipReviewStore.setState({ review: null })
}

export function onClipReviewPlay(video: HTMLVideoElement) {
  if (useClipReviewStore.getState().review?.stoppedAt !== undefined) releaseClipReview(video)
}

export function onClipReviewSeek(video: HTMLVideoElement) {
  const { review } = useClipReviewStore.getState()
  if (!review || review.video !== video) return
  const time = video.currentTime
  if (review.stoppedAt !== undefined) {
    if (Math.abs(time - review.stoppedAt) > 1e-5) releaseClipReview(video)
    return
  }
  const clip = useClipStore.getState().clips.find((clip) => clip.id === review.clipIds[review.index])
  // Chromium reports seeks at microsecond precision. Tolerate flooring at a clip's start.
  if (!clip || time < clip.start - 1e-5 || time > clip.end + 1e-5) releaseClipReview(video)
}

export function clipReviewControls(video: HTMLVideoElement): boolean {
  return useClipReviewStore.getState().review?.video === video
}

/** Advances past the current clip's exclusive end, returning true if the video moved or stopped. */
export function advanceClipReview(video: HTMLVideoElement, ended = false): boolean {
  const { review } = useClipReviewStore.getState()
  if (!review || review.video !== video || review.stoppedAt !== undefined || video.seeking || (video.paused && !ended)) return false
  const { clips, selectClip } = useClipStore.getState()
  const current = clips.find((clip) => clip.id === review.clipIds[review.index])
  if (current && !ended && video.currentTime < current.end - 1e-5) return false
  const { seek, play, duration } = useVideoStore.getState()
  const clipById = new Map(clips.map((clip) => [clip.id, clip]))
  for (let index = review.index + 1; index < review.clipIds.length; index++) {
    const next = clipById.get(review.clipIds[index])
    if (!next || next.start >= duration) continue
    useClipReviewStore.setState({ review: { ...review, index } })
    selectClip(next.id)
    seek(next.start)
    if (video.paused) play()
    return true
  }
  stopClipReview()
  return true
}
