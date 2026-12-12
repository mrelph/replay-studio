import { useEffect, useRef } from 'react'
import { Camera, Trash2, X } from 'lucide-react'
import { useCameraStore } from '@/stores/cameraStore'
import { useVideoStore } from '@/stores/videoStore'
import { cameraAt, MAX_CAMERA_KEYS, normalizeCamera, wide, type CameraKey } from '@/utils/camera'
import { formatTimecode, frameIndexAt, frameStart, timeForFrame } from '@/utils/frames'
import { Button, IconButton, Select } from './ui'

export default function CameraPanel({ close }: { close: () => void }) {
  const { keys, edit, preview: draft, setPreview: setDraft } = useCameraStore()
  const { videoElement: video, duration, currentTime, fps, seek, play, shuttleStop } = useVideoStore()
  const frame = frameIndexAt(currentTime, fps)
  const time = frameStart(frame, fps)
  const current = keys.find(k => k.time >= 0 && frameIndexAt(k.time, fps) === frame)
  const pose = draft ?? current ?? cameraAt(keys, time)
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => () => setDraft(null), [frame, keys, setDraft])
  useEffect(() => {
    if (!video || !ref.current) return
    const canvas = ref.current
    const paint = () => {
      if (video.readyState >= 2) canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    }
    paint()
    video.addEventListener('seeked', paint)
    return () => video.removeEventListener('seeked', paint)
  }, [video, currentTime])

  const adjust = (patch: Partial<CameraKey>) => {
    shuttleStop()
    setDraft(normalizeCamera({ ...pose, ...patch, time }))
  }
  const aim = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect()
    adjust({ zoom: pose.zoom === 1 ? 2 : pose.zoom, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height })
  }
  const save = (value: CameraKey) => {
    edit([...keys.filter(k => k !== current), { ...value, time }])
    setDraft(null)
  }
  const full = !current && keys.length >= MAX_CAMERA_KEYS
  return (
    <section className="w-full flex-1 min-h-0 overflow-auto p-3 space-y-3 bg-surface-elevated border-l border-border-subtle text-xs text-text-secondary">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold text-sm text-text-primary"><Camera size={16} /> Camera</h2>
        <IconButton size="sm" onClick={close} aria-label="Close camera"><X size={16} /></IconButton>
      </div>
      <p>Drag on the picture below to preview the crop on the video. Set a wide shot before and after to zoom in and back out.</p>
      <div className="relative overflow-hidden cursor-crosshair touch-none rounded-md bg-black"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); aim(e) }}
        onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) aim(e) }}>
        <canvas ref={ref} width={440} height={Math.round(440 * ((video?.videoHeight || 9) / (video?.videoWidth || 16)))} className="w-full" />
        <div className="absolute border-2 border-accent pointer-events-none" style={{
          left: (pose.x - 0.5 / pose.zoom) * 100 + '%', top: (pose.y - 0.5 / pose.zoom) * 100 + '%',
          width: 100 / pose.zoom + '%', height: 100 / pose.zoom + '%', boxShadow: '0 0 0 500px #0008',
        }} />
      </div>
      <label className="block">Zoom · {pose.zoom.toFixed(2)}×
        <input type="range" min={1} max={5} step={0.05} className="w-full accent-[var(--color-accent)]"
          value={pose.zoom} onChange={e => adjust({ zoom: e.target.valueAsNumber })} />
      </label>
      <label className="flex items-center justify-between">Move into shot
        <Select value={pose.ease} onChange={e => adjust({ ease: e.target.value as CameraKey['ease'] })}>
          <option value="smooth">Smooth</option><option value="linear">Linear</option><option value="cut">Cut</option>
        </Select>
      </label>
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" disabled={full || !duration} onClick={() => save(pose)}>{current ? 'Update shot' : 'Set shot'}</Button>
        <Button size="sm" variant="secondary" disabled={full || !duration} onClick={() => save(wide)}>Set wide</Button>
      </div>
      {full && <p>Remove a shot before adding another.</p>}
      {draft && <div className="flex items-center gap-2">
        <span className="text-warning">Preview only. Set this shot before moving on.</span>
        <Button size="sm" variant="secondary" onClick={() => setDraft(null)}>Reset</Button>
      </div>}
      <div className="flex items-center justify-between border-t border-border-subtle pt-2">
        <strong>Shots · {keys.length}</strong>
        <Button variant="secondary" size="sm" disabled={!keys.length} onClick={() => {
          shuttleStop()
          seek(Math.max(0, keys[0].time - 0.5))
          play()
        }}>Preview</Button>
      </div>
      {keys.map(k => (
        <div key={k.time} className="flex items-center gap-1">
          <button className={`flex flex-1 items-center justify-between rounded px-2 py-1.5 hover:bg-accent-subtle ${current === k ? 'bg-accent-subtle text-accent' : ''}`}
            onClick={() => { shuttleStop(); seek(timeForFrame(frameIndexAt(k.time, fps), fps)) }}>
            <span className="studio-time text-sm">{formatTimecode(k.time, fps)}</span>
            <span>{k.zoom.toFixed(1)}× · {k.ease}</span>
          </button>
          <IconButton size="sm" aria-label="Delete shot" onClick={() => edit(keys.filter(key => key !== k))}><Trash2 size={14} /></IconButton>
        </div>
      ))}
      <p>The last shot stays in view. Set a wide shot later to pull back. Camera moves apply to exports.</p>
    </section>
  )
}
