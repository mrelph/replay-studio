import { useMicrophone } from '@/voice/microphone'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from '@/components/ui'
import { useVideoStore } from '@/stores/videoStore'
import { useTakeRecording } from '@/voice/takeRecording'
import { useVoiceRecording } from '@/voice/voiceRecording'

const PROXY_URL_BASE = 'local-video://playback-proxy/'

interface SourceSwitch {
  time: number
  resume: boolean
}

export function usePlaybackProxy(originalSrc: string, sourcePath: string | undefined, videoRef: RefObject<HTMLVideoElement>) {
  const [playbackSrc, setPlaybackSrc] = useState(originalSrc)
  const [isBuilding, setIsBuilding] = useState(false)
  const [isSwitching, setIsSwitching] = useState(false)
  const [proxyId, setProxyId] = useState<string | null>(null)
  const request = useRef<string | null>(null)
  const proxy = useRef<string | null>(null)
  const transition = useRef<SourceSwitch | null>(null)
  const sampling = useMicrophone(state => state.sampling)
  const isTaking = useTakeRecording((state) => state.take !== null)
  const isRecording = useVoiceRecording((state) => state.recording !== null)
  const hasTransientPlayback = useVideoStore((state) => (
    state.freezeTiming !== null || state.autoHold?.endedAt === null || state.slowRecording !== null
  ))
  const hasMetadata = useVideoStore((state) => state.duration > 0)
  const isProxy = playbackSrc !== originalSrc
  const available = Boolean(sourcePath && window.electronAPI)
  const disabled = isSwitching || !hasMetadata || Boolean(proxyId && (isTaking || isRecording || sampling || hasTransientPlayback))

  useEffect(() => () => {
    if (request.current) void window.electronAPI?.cancelMediaPreview(request.current).catch(() => {})
    if (proxy.current) void window.electronAPI?.releasePlaybackProxy(proxy.current).catch(() => {})
    request.current = null
    proxy.current = null
  }, [])

  const select = async () => {
    const api = window.electronAPI
    if (!sourcePath || !api || disabled) return
    if (request.current) {
      void api.cancelMediaPreview(request.current).catch(() => {})
      request.current = null
      setIsBuilding(false)
      return
    }
    if (proxy.current) {
      const video = videoRef.current
      if (!video || transition.current) return
      transition.current = { time: video.currentTime, resume: !video.paused }
      useVideoStore.getState().shuttleStop()
      setIsSwitching(true)
      setPlaybackSrc(isProxy ? originalSrc : `${PROXY_URL_BASE}${proxy.current}`)
      return
    }

    const id = crypto.randomUUID()
    request.current = id
    setIsBuilding(true)
    try {
      const result = await api.createPlaybackProxy(sourcePath, id)
      if (request.current !== id) {
        if ('proxyId' in result) void api.releasePlaybackProxy(result.proxyId).catch(() => {})
        return
      }
      if ('error' in result) {
        console.error(result.error)
        toast('error', 'Could not create a playback proxy')
      } else {
        proxy.current = result.proxyId
        setProxyId(result.proxyId)
      }
    } catch (error) {
      if (request.current === id) {
        console.error(error)
        toast('error', 'Could not create a playback proxy')
      }
    } finally {
      if (request.current === id) {
        request.current = null
        setIsBuilding(false)
      }
    }
  }

  const completeSwitch = useCallback((video: HTMLVideoElement) => {
    const pending = transition.current
    if (!pending) return
    transition.current = null
    video.currentTime = Math.min(pending.time, video.duration)
    useVideoStore.getState().setCurrentTime(video.currentTime)
    setIsSwitching(false)
    if (pending.resume && video.currentTime < video.duration) void video.play().catch(() => {})
  }, [])

  const handlePlaybackError = useCallback((video: HTMLVideoElement) => {
    if (!video.getAttribute('src')?.startsWith(PROXY_URL_BASE)) {
      transition.current = null
      setIsSwitching(false)
      return false
    }
    transition.current ??= { time: useVideoStore.getState().currentTime, resume: !video.paused }
    if (proxy.current) void window.electronAPI?.releasePlaybackProxy(proxy.current).catch(() => {})
    proxy.current = null
    setProxyId(null)
    setIsSwitching(true)
    setPlaybackSrc(originalSrc)
    toast('error', 'Proxy playback failed. Switched to the original video')
    return true
  }, [originalSrc])

  const label = isSwitching ? 'Switching preview…' : isBuilding ? 'Cancel proxy' : isProxy ? 'Use original' : proxyId ? 'Use proxy' : 'Create proxy'
  const title = isBuilding ? 'Cancel proxy generation' : isProxy ? 'Switch playback to the original video' : 'Use a smaller copy for playback. Exports use the original video.'
  return { available, disabled, isBuilding, label, title, select, playbackSrc, transition, completeSwitch, handlePlaybackError }
}
