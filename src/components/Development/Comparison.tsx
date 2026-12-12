import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import { Button, Select } from '@/components/ui'
import { formatTimelineTime } from '@/utils/timelineViewport'
import { comparisonDuration, comparisonSources, gameLabel, type DevelopmentClip } from './developmentModel'

function comparisonLabel(pick: DevelopmentClip) {
  return [pick.game.date, gameLabel(pick.game), pick.clip.name].filter(Boolean).join(' · ')
}

export default function Comparison({ clips }: { clips: DevelopmentClip[] }) {
  const [beforeId, setBeforeId] = useState('')
  const [afterId, setAfterId] = useState('')
  const available = clips.filter(({ game }) => game.videoUrl).sort((a, b) => (
    a.game.date.localeCompare(b.game.date) || a.clip.start - b.clip.start
  ))
  const before = available.find(({ id }) => id === beforeId) ?? available[0]
  const after = available.find(({ id }) => id === afterId && id !== before?.id) ??
    [...available].reverse().find(({ id }) => id !== before?.id)

  if (!before || !after) return <p className="mt-3 text-sm text-text-secondary">Choose a skill with at least two clips with available video to compare.</p>

  return (
    <div className="mt-3 space-y-3">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {[{ label: 'Before', pick: before }, { label: 'After', pick: after }].map(({ label, pick }) => (
          <label key={label} className="block min-w-0 space-y-1 text-xs text-text-secondary">
            <span>{label}</span>
            <Select className="w-full" value={pick.id} onChange={(event) => {
              const selected = event.target.value
              if (label === 'Before') {
                setBeforeId(selected)
                if (selected === after.id) setAfterId(before.id)
              } else {
                setAfterId(selected)
                if (selected === before.id) setBeforeId(after.id)
              }
            }}>
              {available.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>{comparisonLabel(candidate)}</option>
              ))}
            </Select>
          </label>
        ))}
      </div>
      <SyncedPlayback key={JSON.stringify([before.id, before.game.videoUrl, before.clip.start, before.clip.end, after.id, after.game.videoUrl, after.clip.start, after.clip.end])} before={before} after={after} />
    </div>
  )
}

function SyncedPlayback({ before, after }: { before: DevelopmentClip; after: DevelopmentClip }) {
  const left = useRef<HTMLVideoElement>(null)
  const right = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')
  const [position, setPosition] = useState(0)
  const duration = comparisonDuration(before, after)
  const lockedPosition = useRef(0)
  const playingRef = useRef(false)

  function pause() {
    playingRef.current = false
    left.current?.pause()
    if (right.current) {
      right.current.pause()
      right.current.playbackRate = 1
    }
    setPlaying(false)
  }

  function seek(offset: number) {
    const [leftTime, rightTime] = comparisonSources(before, after, offset)
    if (left.current && left.current.readyState >= 1) left.current.currentTime = leftTime
    if (right.current && right.current.readyState >= 1) right.current.currentTime = rightTime
    lockedPosition.current = offset
    setPosition(offset)
  }

  async function play() {
    if (!left.current || !right.current) return
    seek(position >= duration - 0.01 ? 0 : position)
    setError('')
    playingRef.current = true
    setPlaying(true)
    try {
      await Promise.all([left.current.play(), right.current.play()])
    } catch {
      if (playingRef.current) {
        pause()
        setError('Both clips must load before playback can start.')
      }
    }
  }

  useEffect(() => {
    if (!playing) return
    let frame: number
    function sync() {
      if (!playingRef.current || !left.current || !right.current) return
      const elapsed = Math.min(duration, Math.max(0, left.current.currentTime - before.clip.start))
      const afterTime = after.clip.start + elapsed
      lockedPosition.current = elapsed
      setPosition(elapsed)
      if (elapsed >= duration - 0.015 || left.current.ended || right.current.ended) {
        playingRef.current = false
        left.current.pause()
        right.current.pause()
        setPlaying(false)
        return
      }
      if (!left.current.seeking && !right.current.seeking && left.current.readyState >= 2 && right.current.readyState >= 2) {
        const drift = afterTime - right.current.currentTime
        right.current.playbackRate = Math.abs(drift) > 0.035 ? Math.max(0.9, Math.min(1.1, 1 + drift)) : 1
        if (Math.abs(drift) > 0.35) right.current.currentTime = afterTime
      }
      frame = requestAnimationFrame(sync)
    }
    frame = requestAnimationFrame(sync)
    return () => cancelAnimationFrame(frame)
  }, [playing, duration, before.clip.start, after.clip.start])

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {[{ label: 'Before', pick: before, ref: left }, { label: 'After', pick: after, ref: right }].map(({ label, pick, ref }) => (
          <video
            key={label}
            ref={ref}
            className="aspect-video w-full rounded-md bg-black object-contain"
            aria-label={`${label} clip ${pick.clip.name}`}
            src={pick.game.videoUrl}
            preload="auto"
            muted
            playsInline
            onLoadedMetadata={(event) => { event.currentTarget.currentTime = pick.clip.start + lockedPosition.current }}
            onCanPlay={() => setReady((left.current?.readyState ?? 0) >= 2 && (right.current?.readyState ?? 0) >= 2)}
            onError={() => { pause(); setReady(false); setError(`${label} clip could not load.`) }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={!ready} onClick={() => playing ? pause() : void play()}>
          {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? 'Pause both' : 'Play both'}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={!ready} onClick={() => { pause(); seek(0) }}>
          <RotateCcw size={14} /> Restart
        </Button>
        <input className="min-w-24 flex-1 accent-accent" type="range" aria-label="Shared clip position" disabled={!ready}
          min={0} max={duration} step={0.01} value={position} onChange={(event) => { pause(); seek(Number(event.target.value)) }} />
        <span className="font-mono text-xs text-text-secondary">{formatTimelineTime(position, 1)} / {formatTimelineTime(duration, 1)}</span>
      </div>
      {error && <p role="status" className="text-sm text-error">{error}</p>}
    </>
  )
}
