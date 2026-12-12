import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Film, Loader2, Play } from 'lucide-react'
import { Button } from '@/components/ui'
import { type ReelPlan } from '@/export/reelPlan'
import { renderReel, type ReelProgress, type RenderedReelPreview } from '@/export/reelRenderer'
import { reelProgressLabel } from '@/export/reelSelection'
import { type SpeedRegionLike } from '@/export/speedMap'
import { useCameraStore } from '@/stores/cameraStore'
import { type Annotation } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { type ClipExportQuality, type VideoProbe } from '@/types/clip'
import { type AudioMixLevels, type VoiceClip, type VoiceDuck } from '@/types/voice'
import { type CameraKey } from '@/utils/camera'
import { exportBlockedByTake } from '@/voice/takeRecording'

interface ReelPreviewProps {
  plan: ReelPlan | null
  probe: VideoProbe | null
  sourcePath: string | null
  annotations: Annotation[]
  speedRegions?: SpeedRegionLike[]
  voiceClips?: VoiceClip[]
  voiceDuck?: VoiceDuck
  audioMix?: AudioMixLevels
  quality: ClipExportQuality
  disabled: boolean
  onRenderingChange: (rendering: boolean) => void
  activeClipId?: string | null
}

type PreviewInput = Omit<ReelPreviewProps, 'disabled' | 'onRenderingChange' | 'activeClipId'> & { camera: CameraKey[] }

type PreviewPhase =
  | { kind: 'idle' }
  | { kind: 'rendering'; input: PreviewInput; progress: ReelProgress | null; cancelling: boolean }
  | { kind: 'ready'; input: PreviewInput; media: RenderedReelPreview }
  | { kind: 'error'; input: PreviewInput; message: string }

export default function ReelPreview({
  plan, probe, sourcePath, annotations, speedRegions, voiceClips, voiceDuck, audioMix, quality,
  disabled, onRenderingChange, activeClipId,
}: ReelPreviewProps) {
  const camera = useCameraStore((s) => s.keys)
  const input = useMemo<PreviewInput>(() => ({
    plan, probe, sourcePath, annotations, speedRegions, voiceClips, voiceDuck, audioMix, quality, camera,
  }), [plan, probe, sourcePath, annotations, speedRegions, voiceClips, voiceDuck, audioMix, quality, camera])
  const [phase, setPhase] = useState<PreviewPhase>({ kind: 'idle' })
  const controllerRef = useRef<AbortController | null>(null)
  const mediaRef = useRef<RenderedReelPreview | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const ready = phase.kind === 'ready' && phase.input === input ? phase.media : null
  const outOfDate = phase.kind === 'ready' && phase.input !== input
  const error = phase.kind === 'error' && phase.input === input ? phase.message : null

  const releaseMedia = useCallback(() => {
    const media = mediaRef.current
    mediaRef.current = null
    if (media) void window.electronAPI.reelReleasePreview(media.reelId)
  }, [])

  // Changing the reel removes the previous preview immediately and cancels an in-flight render.
  useEffect(() => () => {
    controllerRef.current?.abort()
    releaseMedia()
  }, [input, releaseMedia])

  const seekChapter = useCallback(() => {
    const video = videoRef.current
    const part = plan?.parts.find((entry) => entry.clip.id === activeClipId)
    const chapter = part && plan?.chapters[part.number - 1]
    if (video && video.readyState > 0 && chapter && probe) video.currentTime = chapter.startFrame / probe.fps
  }, [activeClipId, plan, probe])

  useEffect(() => {
    if (ready) seekChapter()
  }, [ready, seekChapter])

  useEffect(() => {
    if (disabled) videoRef.current?.pause()
  }, [disabled])

  async function preparePreview() {
    if (!sourcePath || !probe || !plan || !window.electronAPI || disabled || controllerRef.current || exportBlockedByTake()) return
    const controller = new AbortController()
    controllerRef.current = controller
    onRenderingChange(true)
    setPhase({ kind: 'rendering', input, progress: null, cancelling: false })

    try {
      const result = await renderReel({
        ...input, plan, probe, sourcePath, preview: true, signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setPhase({ kind: 'rendering', input, progress, cancelling: false })
        },
      })
      if (controller.signal.aborted) {
        if (result.preview) void window.electronAPI.reelReleasePreview(result.preview.reelId)
        setPhase({ kind: 'idle' })
      } else if (result.success && result.preview) {
        mediaRef.current = result.preview
        setPhase({ kind: 'ready', input, media: result.preview })
      } else {
        setPhase({ kind: 'error', input, message: result.error ?? 'Could not prepare the reel preview' })
      }
    } catch (err) {
      setPhase(controller.signal.aborted ? { kind: 'idle' } : {
        kind: 'error', input, message: err instanceof Error ? err.message : 'Could not prepare the reel preview',
      })
    } finally {
      controllerRef.current = null
      onRenderingChange(false)
    }
  }

  function cancelPreview() {
    controllerRef.current?.abort()
    setPhase((current) => current.kind === 'rendering' ? { ...current, cancelling: true } : current)
  }

  if (ready) {
    return (
      <video
        ref={videoRef}
        src={ready.url}
        aria-label="Highlight reel preview"
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={seekChapter}
        onPlay={() => {
          const source = useVideoStore.getState()
          source.clearAutoHold()
          source.pause()
        }}
        onKeyDown={(event) => event.stopPropagation()}
        onError={() => {
          releaseMedia()
          setPhase({ kind: 'error', input, message: 'Could not play the reel preview' })
        }}
        className="aspect-video w-full rounded-lg bg-black object-contain"
      />
    )
  }

  if (phase.kind === 'rendering') {
    const cancelling = phase.cancelling || phase.input !== input
    const progress = phase.progress?.percent ?? 0
    return (
      <div className="flex aspect-video min-h-44 flex-col items-center justify-center gap-3 rounded-lg border border-border-subtle bg-surface-sunken p-4">
        <div className="flex items-center gap-2 text-sm text-text-secondary" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {cancelling ? 'Cancelling preview…' : phase.progress ? reelProgressLabel(phase.progress) : 'Preparing preview…'}
        </div>
        <progress className="w-full max-w-56 accent-accent" aria-label="Preview progress" value={progress} max={100} />
        <Button variant="ghost" size="sm" onClick={cancelPreview} disabled={cancelling}>Cancel preview</Button>
      </div>
    )
  }

  return (
    <div className="flex aspect-video min-h-44 flex-col items-center justify-center gap-3 rounded-lg border border-border-subtle bg-surface-sunken p-4">
      <Film className="h-6 w-6 text-text-tertiary" aria-hidden="true" />
      <Button variant="secondary" onClick={preparePreview} disabled={disabled || !plan || !probe || !sourcePath}>
        <Play className="h-4 w-4" aria-hidden="true" />
        {outOfDate ? 'Refresh preview' : 'Prepare preview'}
      </Button>
      {error && <p role="alert" className="max-h-20 overflow-auto break-words text-center text-xs text-error">{error}</p>}
    </div>
  )
}
