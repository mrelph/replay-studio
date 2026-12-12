import { useEffect, useMemo, useRef, useState } from 'react'
import { Film, SkipBack, SkipForward } from 'lucide-react'
import { useClipStore } from '@/stores/clipStore'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { useSpeedStore } from '@/stores/speedStore'
import { createClipThumbnailLoader } from '../Clips/clipThumbnails'
import { formatTimelineTime, type TimelineViewport } from '@/utils/timelineViewport'
import { buildOutputTimeline, exportSpeedSteps } from '@/export/outputTimeline'
import { withVoiceFreezes } from '@/export/voiceMix'

export function TimelineExtras({ filmstrip, onToggle }: { filmstrip: boolean; onToggle: () => void }) {
  const { duration, fps, currentTime, seek } = useVideoStore()
  const { clips, selectedClipId } = useClipStore()
  const annotations = useDrawingStore(s => s.annotations)
  const voice = useVoiceStore(s => s.clips)
  const speed = useSpeedStore(s => s.regions)
  const selected = clips.find(c => c.id === selectedClipId)
  const output = useMemo(() => selected && buildOutputTimeline(selected,
    withVoiceFreezes(annotations, voice, fps), fps, exportSpeedSteps(speed, { fps, duration })
  ).duration, [selected, annotations, voice, fps, speed, duration])
  const moments = useMemo(() => [
    ...clips.map(c => c.start), ...annotations.map(a => a.startTime),
    ...voice.map(v => v.startTime), ...speed.map(r => r.start),
  ].sort((a, b) => a - b), [clips, annotations, voice, speed])
  const next = moments.findIndex(t => t > currentTime + 0.5 / fps)
  const previous = moments.findIndex(t => t >= currentTime - 0.5 / fps)
  const back = (previous < 0 ? moments.length : previous) - 1
  const button = 'grid place-items-center rounded w-7 h-7 hover:bg-accent-subtle disabled:opacity-30 text-text-secondary'
  return (
    <div className="flex items-center">
      <button className={button} disabled={back < 0} title="Previous moment" onClick={() => seek(moments[back])}><SkipBack size={14} /></button>
      <button className={button} disabled={next < 0} title="Next moment" onClick={() => seek(moments[next])}><SkipForward size={14} /></button>
      <button className={button + (filmstrip ? ' bg-accent-subtle !text-accent' : '')} aria-pressed={filmstrip} title="Show video frames" onClick={onToggle}><Film size={15} /></button>
      {selected && output !== undefined && (
        <span className="studio-time text-text-secondary text-sm ml-2 hidden xl:inline" title="Selected clip with holds and speed changes">
          Source {(selected.end - selected.start).toFixed(1)}s · Output {output.toFixed(1)}s
        </span>
      )}
    </div>
  )
}

function Frame({ observe, time }: { observe: ReturnType<typeof createClipThumbnailLoader>; time: number }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [image, setImage] = useState<string>()
  useEffect(() => {
    const el = ref.current
    if (!el) return
    return observe(el, time, setImage)
  }, [observe, time])
  return (
    <button ref={ref} className="flex-1 min-w-0 bg-surface-sunken hover:ring-1 hover:ring-accent hover:z-10"
      title={formatTimelineTime(time, 2)} onClick={() => useVideoStore.getState().seek(time)}>
      {image && <img src={image} alt="" className="w-full h-full object-cover" />}
    </button>
  )
}

export function Filmstrip({ view, width }: { view: TimelineViewport; width: number }) {
  const src = useVideoStore(s => s.videoElement?.src ?? '')
  const observe = useMemo(() => createClipThumbnailLoader(src), [src])
  const count = Math.max(1, Math.min(32, Math.round(width / 84)))
  // Defer decoding while panning, and never display stale frames against the new ruler.
  const [ready, setReady] = useState('')
  const range = [view.start, view.span, count].join('/')
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(range), 160)
    return () => window.clearTimeout(timer)
  }, [range])
  return (
    <div className="flex h-12 gap-px mb-1" aria-label="Video frames">
      {ready === range && Array.from({ length: count }, (_, i) => {
        const time = view.start + (i + 0.5) * view.span / count
        return <Frame key={time} observe={observe} time={time} />
      })}
    </div>
  )
}
