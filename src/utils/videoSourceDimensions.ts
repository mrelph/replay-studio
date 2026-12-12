const originalDimensions = new WeakMap<HTMLVideoElement, { width: number; height: number }>()

export function rememberVideoSourceDimensions(video: HTMLVideoElement): void {
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    originalDimensions.set(video, { width: video.videoWidth, height: video.videoHeight })
  }
}

export function videoSourceDimensions(video: HTMLVideoElement): { width: number; height: number } {
  return originalDimensions.get(video) ?? { width: video.videoWidth, height: video.videoHeight }
}
