import { discussionBoundary } from '@/export/discussion'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Maximize, Minimize, Pause, Play, X } from 'lucide-react'
import { useProductionStore, type Job } from '@/stores/productionStore'

export default function ShowPlayer({job}: {job: Job}) {
  const root = useRef<HTMLDivElement>(null)
  const media = useRef<HTMLVideoElement>(null)
  const last = useRef(0)
  const [paused,setPaused] = useState(true)
  const [hold,setHold] = useState<number>()
  const [position,setPosition] = useState(0)
  const [full,setFull] = useState(false)
  const [finished,setFinished] = useState(false)
  const [failure,setFailure] = useState('')
  const {path,starts} = job.result!
  const slides = job.plan.slides
  const index = Math.max(0, starts.filter(t => t <= position + 0.001).length-1)
  const close = useCallback(() => {
    media.current?.pause()
    if (document.fullscreenElement === root.current) void document.exitFullscreen()
    useProductionStore.getState().play()
  }, [])
  function seek(i: number) {
    const video = media.current!
    last.current = starts[i] ?? 0
    video.currentTime = last.current
    setFinished(false)
    setHold(undefined)
    setPosition(last.current)
  }
  function toggle() {
    const video = media.current!
    if (finished) seek(0)
    else if (hold !== undefined) seek(hold)
    if (video.paused) void video.play().catch(() => setFailure('Playback unavailable. Prepare another preview.'))
    else video.pause()
  }
  useEffect(() => {
    const video = media.current!
    const pauses = slides.map(s => !!s.pauseAfter)
    root.current?.focus()
    const fullscreen = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange',fullscreen)
    let frame = 0
    function tick() {
      if (!video.paused && !video.seeking) {
        const now = video.currentTime
        const boundary = discussionBoundary(starts,last.current,now,pauses)
        if (boundary > 0) {
          video.pause()
          video.currentTime = Math.max(0,starts[boundary]-1/30)
          setHold(boundary)
        }
        last.current = video.currentTime
        setPosition(video.currentTime)
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      document.removeEventListener('fullscreenchange',fullscreen)
      cancelAnimationFrame(frame)
    }
  }, [slides,starts])
  return createPortal(<div ref={root} role="dialog" aria-modal="true" aria-label="Present film session" tabIndex={-1}
    className="fixed inset-0 z-[120] flex flex-col bg-black text-white outline-none"
    onKeyDown={event => {
      event.stopPropagation()
      if (event.target instanceof HTMLSelectElement) return
      if (event.key === 'ArrowLeft') seek(Math.max(0,index-1))
      else if (event.key === 'ArrowRight') seek(Math.min(starts.length-1,index+1))
      else if (event.key === ' ') toggle()
      else if (event.key === 'Escape') close()
      else return
      event.preventDefault()
    }}>
    <video ref={media} src={'local-video://video/' + encodeURIComponent(path)} autoPlay playsInline
      className="min-h-0 w-full flex-1 object-contain" onClick={toggle}
      onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onEnded={() => {setFinished(true); last.current=0}}
      onError={() => setFailure('Preview unavailable. Close this view and render again.')}/>
    {finished && <p role="status" className="p-2 text-center text-amber-300">{slides[slides.length-1].pauseAfter ? 'Discussion pause · ' : ''}End of session · Press Space to replay</p>}
    {failure && <p role="alert" className="p-3 text-center">{failure}</p>}
    {hold !== undefined && <p role="status" className="p-2 text-center text-amber-300">Discussion pause · Press Space to continue</p>}
    <div className="flex items-center gap-4 bg-slate-950 px-4 py-3">
      <button className="disabled:opacity-40" disabled={!index} aria-label="Previous slide" onClick={() => seek(index-1)}><ChevronLeft/></button>
      <button aria-label={paused ? 'Play presentation':'Pause presentation'} onClick={toggle}>{paused ? <Play/>:<Pause/>}</button>
      <button className="disabled:opacity-40" disabled={index >= starts.length-1} aria-label="Next slide" onClick={() => seek(index+1)}><ChevronRight/></button>
      <select className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 p-2 text-sm" value={index}
        aria-label="Jump to slide" onChange={e => {seek(Number(e.target.value)); root.current?.focus()}}>
        {slides.map((s,i) => <option key={i} value={i}>{i+1} / {slides.length} · {s.title}</option>)}
      </select>
      <button aria-label="Toggle fullscreen" onClick={() => void (full ? document.exitFullscreen() : root.current!.requestFullscreen()).catch(() => setFailure('Fullscreen unavailable. You can still play in this window.'))}>{full ? <Minimize/>:<Maximize/>}</button>
      <button aria-label="End presentation" onClick={close}><X/></button>
    </div>
  </div>, document.body)
}
