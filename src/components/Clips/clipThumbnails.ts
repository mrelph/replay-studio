const THUMBNAIL_WIDTH = 176
const THUMBNAIL_HEIGHT = 100
const CACHE_LIMIT = 96
const DECODE_TIMEOUT = 6000
const DECODER_IDLE_TIMEOUT = 1500

interface ThumbnailRequest {
  time: number
  show: (image: string | undefined) => void
}

function waitForVideo(
  video: HTMLVideoElement,
  events: string[],
  ready: () => boolean,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || video.error) return Promise.reject()
  if (ready()) return Promise.resolve()

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeout)
      events.forEach((event) => video.removeEventListener(event, check))
      video.removeEventListener('error', fail)
      signal.removeEventListener('abort', fail)
    }
    const fail = () => {
      cleanup()
      reject()
    }
    const check = () => {
      if (ready()) {
        cleanup()
        resolve()
      }
    }
    const timeout = window.setTimeout(fail, DECODE_TIMEOUT)
    events.forEach((event) => video.addEventListener(event, check))
    video.addEventListener('error', fail)
    signal.addEventListener('abort', fail)
  })
}

async function captureThumbnail(video: HTMLVideoElement, time: number, signal: AbortSignal): Promise<string> {
  await waitForVideo(video, ['loadedmetadata'], () => video.readyState >= video.HAVE_METADATA, signal)

  const lastFrameTime = Math.max(0, video.duration - 0.001)
  const target = Number.isFinite(lastFrameTime) ? Math.min(time, lastFrameTime) : time
  if (video.currentTime !== target) video.currentTime = target
  await waitForVideo(video, ['seeked', 'loadeddata', 'canplay'], () => (
    !video.seeking && video.readyState >= video.HAVE_CURRENT_DATA
  ), signal)

  const canvas = document.createElement('canvas')
  canvas.width = THUMBNAIL_WIDTH
  canvas.height = THUMBNAIL_HEIGHT
  const context = canvas.getContext('2d')
  if (!context || !video.videoWidth || !video.videoHeight) throw new Error('No video frame available')
  const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight)
  const width = video.videoWidth * scale
  const height = video.videoHeight * scale
  context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
  return canvas.toDataURL('image/webp', 0.78)
}

/** One lazy decoder per source, with a queue limited to frames in the visible list. */
export function createClipThumbnailLoader(src: string) {
  const cache = new Map<number, string | null>()
  const requests = new Map<Element, ThumbnailRequest>()
  const visible = new Set<Element>()
  const pending = new Set<Element>()
  let observer: IntersectionObserver | undefined
  let decoder: { video: HTMLVideoElement; controller: AbortController } | undefined
  let loading = false
  let idleTimeout: number | undefined

  function releaseDecoder() {
    window.clearTimeout(idleTimeout)
    if (decoder) {
      decoder.controller.abort()
      decoder.video.removeAttribute('src')
      decoder.video.load()
      decoder = undefined
    }
  }

  async function drainQueue() {
    if (loading || pending.size === 0) return
    loading = true
    window.clearTimeout(idleTimeout)
    while (pending.size > 0) {
      const element = pending.values().next().value!
      pending.delete(element)
      const request = requests.get(element)
      if (!request) continue

      let image = cache.get(request.time)
      if (image === undefined) {
        if (!decoder) {
          const video = document.createElement('video')
          video.crossOrigin = 'anonymous'
          video.muted = true
          video.preload = 'auto'
          video.src = src
          decoder = { video, controller: new AbortController() }
        }
        const { video, controller } = decoder
        try {
          image = await captureThumbnail(video, request.time, controller.signal)
        } catch {
          image = null
        }
        if (controller.signal.aborted) continue
      }

      cache.delete(request.time)
      cache.set(request.time, image)
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!)
      if (visible.has(element) && requests.get(element) === request) request.show(image ?? undefined)
    }
    loading = false
    if (decoder) idleTimeout = window.setTimeout(releaseDecoder, DECODER_IDLE_TIMEOUT)
  }

  return (element: Element, time: number, show: ThumbnailRequest['show']) => {
    if (!src || typeof IntersectionObserver === 'undefined') return
    observer ??= new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const request = requests.get(target)
        if (!request) continue
        if (isIntersecting) {
          visible.add(target)
          pending.add(target)
        } else {
          visible.delete(target)
          pending.delete(target)
          request.show(undefined)
        }
      }
      if (visible.size === 0) releaseDecoder()
      void drainQueue()
    })

    requests.set(element, { time, show })
    observer.observe(element)
    return () => {
      observer?.unobserve(element)
      requests.delete(element)
      visible.delete(element)
      pending.delete(element)
      if (requests.size === 0) {
        observer?.disconnect()
        observer = undefined
        releaseDecoder()
      }
    }
  }
}
