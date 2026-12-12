import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Film, LayoutGrid, ListVideo, Maximize2, Minimize2, Pause, Play, Plus, Repeat, Volume2, VolumeX } from 'lucide-react'
import { Button, IconButton } from '@/components/ui'
import { formatTimelineTime as time } from '@/utils/timelineViewport'
import type { SeasonPick } from '@/types/season'
import FilmFrame from './FilmFrame'
import { pickKey } from './library'

interface ReviewProps {
  matches: SeasonPick[]
  reel: string[]
  toggle: (item: SeasonPick) => void
  addAll: () => void
  hasGames: boolean
  reset: () => void
  games: () => void
  limit: number
  more: () => void
}

interface PreviewProps {
  item: SeasonPick
  autoplay: boolean
  wide: boolean
  loop: boolean
  muted: boolean
  onLoop: () => void
  onMute: () => void
  previous?: () => void
  next?: () => void
}

function Preview({item, autoplay, wide, loop, muted, onLoop, onMute, previous, next}: PreviewProps) {
  const {game, clip} = item
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(clip.start)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [end, setEnd] = useState(clip.end)
  const [finished, setFinished] = useState(false)
  const start = clip.start
  const play = (el: HTMLVideoElement) => {
    if (el.currentTime >= end || el.currentTime < start || finished) el.currentTime = start
    setFinished(false)
    void el.play().catch(e => {
      if (e.name !== 'AbortError') setError('Playback failed. Check this recording in Games.')
    })
  }
  const toggle = () => {
    const el = video.current
    if (!el || !ready) return
    if (el.paused) play(el)
    else el.pause()
  }
  useEffect(() => {
    const el = video.current
    if (!el || !playing) return
    // timeupdate can be 250 ms apart, longer than a quick teaching cue.
    let frame = 0
    function tick() {
      if (!el || el.paused) return
      if (!el.seeking) {
        if (el.currentTime >= end) {
          if (loop) el.currentTime = start
          else {
            el.pause()
            el.currentTime = Math.max(start, end - 1/30)
            setFinished(true)
            setPosition(end)
            return
          }
        }
        setPosition(el.currentTime)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, loop, start, end])

  useEffect(() => {
    const el = video.current
    const pauseHidden = () => { if (document.hidden) el?.pause() }
    document.addEventListener('visibilitychange', pauseHidden)
    return () => {
      document.removeEventListener('visibilitychange', pauseHidden)
      el?.pause()
    }
  }, [])
  if (!game.videoUrl || error) return <div className="grid aspect-video place-items-center bg-surface-sunken p-5 text-center text-text-secondary">
    <div>
      <p role="status">{error || 'Video offline. Reconnect the project or recording in Games.'}</p>
      <div className="mt-3 flex justify-center gap-3">
        <Button size="sm" variant="secondary" disabled={!previous} onClick={previous}>Previous play</Button>
        <Button size="sm" variant="secondary" disabled={!next} onClick={next}>Next play</Button>
      </div>
    </div>
  </div>
  return <>
    <button type="button" aria-label={playing ? 'Pause preview' : 'Play preview'} disabled={!ready} onClick={toggle}
      className={'group relative grid aspect-video w-full place-items-center overflow-hidden bg-black focus-visible:outline-accent ' +
        (wide ? 'max-h-[calc(94vh-14rem)]' : 'max-h-[clamp(12rem,calc(94vh-18rem),48vh)]')}>
      <video ref={video} src={game.videoUrl} muted={muted} playsInline className="absolute inset-0 size-full object-contain"
        onLoadedMetadata={e => {
          const el = e.currentTarget
          if (el.duration <= start) { setError('This play starts after the video ends. Check the source in Games.'); return }
          setEnd(Math.min(clip.end, el.duration))
          el.currentTime = start
          setReady(true)
          if (autoplay) play(el)
        }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => setError('Video unavailable. Check this recording in Games.')}
        onEnded={e => {
          if (loop) { e.currentTarget.currentTime = start; play(e.currentTarget) }
          else { setPosition(end); setFinished(true) }
        }}/>
      {!playing && <span className="relative grid size-12 place-items-center rounded-full bg-black/60 text-white transition-transform group-hover:scale-105"><Play size={22} fill="currentColor"/></span>}
    </button>
    <div className="flex items-center gap-1 bg-surface-sunken px-2 py-1.5">
      <IconButton aria-label="Previous play" disabled={!previous} onClick={previous}><ChevronLeft size={18}/></IconButton>
      <IconButton aria-label={playing ? 'Pause play' : 'Play clip'} variant="active" disabled={!ready} onClick={toggle}>{playing ? <Pause size={16}/> : <Play size={16} fill="currentColor"/>}</IconButton>
      <IconButton aria-label="Next play" disabled={!next} onClick={next}><ChevronRight size={18}/></IconButton>
      <input type="range" aria-label="Scrub play" className="mx-1 min-w-8 flex-1 cursor-pointer accent-accent" disabled={!ready}
        min={start} max={end} step="any" value={position} aria-valuetext={time(position-start,1)}
        onChange={e => {
          const t = e.target.valueAsNumber
          if (video.current) video.current.currentTime = t
          setFinished(false)
          setPosition(t)
        }}/>
      <span className="studio-time whitespace-nowrap text-xs text-text-secondary">{time(position-start,1)} / {time(end-start,1)}</span>
      <IconButton aria-label="Loop play" title="Loop play" aria-pressed={loop} variant={loop ? 'active' : 'ghost'} onClick={onLoop}><Repeat size={16}/></IconButton>
      <IconButton aria-label="Mute preview" title={muted ? 'Unmute preview' : 'Mute preview'} aria-pressed={muted} onClick={onMute}>{muted ? <VolumeX size={16}/> : <Volume2 size={16}/>}</IconButton>
    </div>
  </>
}

export default function PlayReview({matches, reel, toggle, addAll, hasGames, reset, games, limit, more}: ReviewProps) {
  const [grid, setGrid] = useState(false)
  const [wide, setWide] = useState(false)
  const preview = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (wide) preview.current?.scrollIntoView({block:'start'})
  }, [wide])
  const [selection, select] = useState<{id:string, revision:number, results:SeasonPick[]}>()
  const fromGrid = useRef(false)
  const [loop, setLoop] = useState(false)
  const [muted, setMuted] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const visible = matches.slice(0,limit)
  const chosen = selection?.results === matches ? visible.findIndex(p => pickKey(p) === selection.id) : -1
  const index = chosen < 0 ? 0 : chosen
  const current = visible[index]
  const inReel = new Set(reel)
  function choose(i: number) {
    if (grid) fromGrid.current = true
    if (i >= visible.length) more()
    select(old => ({id:pickKey(matches[i]),results:matches,revision:(old?.revision ?? 0)+1}))
    setGrid(false)
  }
  useEffect(() => {
    if (fromGrid.current) {
      preview.current?.scrollIntoView({block:'start'})
      fromGrid.current = false
    }
    if (grid || wide || !list.current) return
    if (chosen < 0) { list.current.scrollTop = 0; return }
    const row = list.current.children[chosen] as HTMLElement
    if (row.offsetTop < list.current.scrollTop || row.offsetTop + row.offsetHeight > list.current.scrollTop + list.current.clientHeight) {
      list.current.scrollTop = row.offsetTop
    }
  }, [chosen,grid,wide])
  function reelButton(pick:SeasonPick) {
    const included = inReel.has(pickKey(pick))
    return <Button size="sm" className="shrink-0" variant={included ? 'secondary' : 'primary'} aria-pressed={included}
      onClick={() => toggle(pick)} disabled={!pick.game.videoUrl && !included}>
      {included ? <Check size={14}/> : <Plus size={14}/>}{included ? 'In reel' : pick.game.videoUrl ? 'Add to reel' : 'Offline'}
    </Button>
  }
  if (!current) return <section className="rounded-lg border border-dashed border-border py-8 text-center">
    <Film className="mx-auto mb-2 text-text-secondary"/>
    <h3 className="font-semibold">{hasGames ? 'No plays match this search' : 'Add a game to start reviewing plays'}</h3>
    <p className="mb-3 mt-1 text-sm text-text-secondary">{hasGames ? 'Clear the filters or add a project with marked clips.' : 'Choose a saved Replay Studio project in Games.'}</p>
    {hasGames && <Button size="sm" variant="secondary" onClick={reset}>Reset search</Button>}
    <Button size="sm" variant="ghost" onClick={games}>Go to games</Button>
  </section>
  return <section aria-label="Review season plays" className="space-y-2"
    onKeyDown={event => {
      if (grid || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement) return
      if (event.key === 'ArrowUp' && index > 0) choose(index-1)
      else if (event.key === 'ArrowDown' && index+1 < matches.length) choose(index+1)
      else return
      event.preventDefault()
    }}>
    <div className="flex flex-wrap items-center gap-2">
      <strong className="tabular-nums">{matches.length} matching {matches.length === 1 ? 'play' : 'plays'}</strong>
      <span className="mr-auto text-xs text-text-secondary">{!grid && <span className="max-lg:hidden">↑ ↓ to move between plays</span>}</span>
      <div className="flex rounded-lg bg-surface-sunken p-1">
        <Button size="sm" variant={grid ? 'ghost' : 'secondary'} aria-pressed={!grid} onClick={() => setGrid(false)}><ListVideo size={14}/>Preview</Button>
        <Button size="sm" variant={grid ? 'secondary' : 'ghost'} aria-pressed={grid} onClick={() => {setWide(false); setGrid(true)}}><LayoutGrid size={14}/>Grid</Button>
      </div>
      {!grid && <IconButton size="sm" aria-label="Wide preview" title={wide ? 'Show play list' : 'Wide preview'} aria-pressed={wide}
        variant={wide ? 'active' : 'ghost'} onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={15}/> : <Maximize2 size={15}/>}</IconButton>}
      <Button size="sm" variant="secondary" disabled={!matches.some(p => p.game.videoUrl)} onClick={addAll}>Add matches to reel</Button>
    </div>
    <div ref={preview} className={'scroll-mt-28 ' + (grid || wide ? '' : 'grid grid-cols-[minmax(0,1fr)_minmax(15rem,32%)] items-start gap-3')}>
      {!grid && <div className="min-w-0 overflow-hidden rounded-xl border border-border-subtle bg-surface-base">
        <Preview key={pickKey(current) + ':' + (chosen < 0 ? 0 : selection?.revision)} item={current} wide={wide} autoplay={chosen >= 0} loop={loop} muted={muted}
          onLoop={() => setLoop(!loop)} onMute={() => setMuted(!muted)}
          previous={index > 0 ? () => choose(index-1) : undefined}
          next={index < matches.length-1 ? () => choose(index+1) : undefined}/>
        <div className="space-y-2 p-3">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs tabular-nums text-text-secondary">{[current.game.opponent || current.game.name,current.game.date,time(current.clip.start)].filter(Boolean).join(' · ')}</p>
              <h3 className="break-words text-base font-semibold">{current.clip.name}</h3>
            </div>
            {reelButton(current)}
          </div>
          {!!current.clip.tags.length && <div className="flex flex-wrap gap-1">{current.clip.tags.map(tag => <span key={tag} className="rounded bg-accent-subtle px-2 py-1 text-xs text-text-primary">{tag}</span>)}</div>}
          {current.clip.notes && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-secondary">{current.clip.notes}</p>}
          {!current.game.videoUrl && <Button size="sm" onClick={games}>Go to games</Button>}
        </div>
      </div>}
      <div ref={list} className={wide ? 'hidden' : grid ? 'grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4' : 'relative max-h-[max(16rem,54vh)] space-y-1 overflow-y-auto pr-1'}>
        {visible.map((item,i) => {
          const {game,clip} = item
          const key = pickKey(item)
          return <article key={key} className={'overflow-hidden rounded-lg border ' + (!grid && i === index ? 'border-accent bg-accent-subtle' : 'border-border-subtle bg-surface-base hover:border-border-strong')}>
            <button type="button" aria-label={'Preview ' + clip.name + ' · ' + (game.opponent || game.name)} aria-current={i === index && !grid ? 'true' : undefined}
              className={'w-full text-left focus-visible:outline-offset-[-3px] focus-visible:outline-accent ' + (grid ? 'block' : 'flex items-center gap-2 p-2')} onClick={() => choose(i)}>
              <div className={'relative shrink-0 overflow-hidden ' + (grid ? '' : 'w-1/3 rounded')}>
                <FilmFrame url={game.videoUrl} time={(clip.start+clip.end)/2}/>
                <span className="studio-time absolute bottom-0 right-0 rounded-tl bg-black/75 px-1 text-xs text-white">{game.videoUrl ? time(clip.end-clip.start,1) : 'Offline'}</span>
              </div>
              <div className={grid ? 'p-3' : 'min-w-0 flex-1'}>
                <p className="truncate text-xs text-text-secondary">{[game.opponent || game.name,game.date].filter(Boolean).join(' · ')}</p>
                <h3 className="flex items-center gap-1 font-semibold"><span className="truncate">{clip.name}</span>{!grid && inReel.has(key) && <Check aria-label="In reel" size={14} className="shrink-0 text-accent"/>}</h3>
                <p className="truncate text-xs text-text-secondary">{clip.tags.join(' · ') || 'Untagged'}</p>
              </div>
            </button>
            {grid && <div className="px-3 pb-3">{reelButton(item)}</div>}
          </article>
        })}
        {matches.length > limit && <Button variant="secondary" className="w-full" onClick={more}>Show more plays</Button>}
      </div>
    </div>
  </section>
}
