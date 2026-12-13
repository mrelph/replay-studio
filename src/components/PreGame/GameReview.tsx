import { useMemo, useRef, useState } from 'react'
import { Check, Clock3, Play, Plus, Search, X } from 'lucide-react'
import { Button, IconButton, Select } from '@/components/ui'
import { useClipStore } from '@/stores/clipStore'
import { usePreGameStore } from '@/stores/preGameStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import type { PreGameLink, PreGamePlay } from '@/types/preGame'
import { anchorIssue, suggestCut } from '@/utils/preGameCuts'
import { applyPreGame, sourceKey, teamKey } from '@/utils/preGameImport'
import { playerLabel } from '@/utils/rosterImport'

const field = 'min-w-0 rounded-md border border-border bg-surface-sunken px-2 py-1.5 text-sm text-text-primary focus:border-accent'
function stamp(seconds: number) {
  const time = Math.floor(seconds)
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
}
function gameClock(ms: number) {
  return stamp(ms / 1000) + (ms % 1000 ? '.' + String(ms % 1000).padStart(3,'0') : '')
}
function clockLabel(play: PreGamePlay) {
  return [play.period == null ? '' : 'P' + play.period, play.clockRemainingMs == null ? '' : gameClock(play.clockRemainingMs)].filter(Boolean).join(' · ')
}

interface Props {
  initial: PreGameLink
  src: string
  changeVideo: () => void
  finish: (start?: number) => void
}

export default function GameReview({ initial, src, changeVideo, finish }: Props) {
  const [link, setLink] = useState(initial)
  const { game, anchors, mediaId, before, after } = link
  const [duration, setDuration] = useState(0)
  const [failed, setFailed] = useState(false)
  const [period, setPeriod] = useState(game.plays.find(p => p.period != null)?.period ?? 1)
  const [clock, setClock] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('')
  const [player, setPlayer] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [current, setCurrent] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const saved = usePreGameStore(s => s.link)
  const active = useTeamProfileStore(s => s.active)
  const sameTeam = active?.id === teamKey(game)
  const sameGame = saved?.game.teamId === game.teamId && saved.game.gameId === game.gameId
  const [replace, setReplace] = useState(!sameTeam || !sameGame)
  const clips = useClipStore(s => s.clips)
  const video = useRef<HTMLVideoElement>(null)
  const stop = useRef<number>()
  const periods = Array.from(new Set([1,2,3,...game.plays.flatMap(p => p.period ?? []),...anchors.map(a => a.period)])).sort((a,b) => a-b)
  const choices = useMemo(() => {
    const known = new Set(clips.map(c => c.id))
    const names = new Map(game.roster.map(p => [p.id, playerLabel({...p, tag: ''})]))
    return game.plays.map(play => {
      const key = sourceKey(game, play)
      const cut = suggestCut(play, anchors, mediaId, duration, before, after)
      const people = play.playerIds.map(id => names.get(id)).filter(Boolean).join(', ')
      return { key, play, people, cut, imported: known.has(key) }
    })
  }, [game, clips, anchors, mediaId, duration, before, after])
  const visible = choices.filter(({play, people}) => (!kind || play.kind === kind)
    && (!player || play.playerIds.includes(player))
    && [play.label, play.note, people, clockLabel(play)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const available = visible.filter(c => !c.imported && 'start' in c.cut)
  const picked = choices.filter(c => selected.has(c.key) && !c.imported && 'start' in c.cut)
  const all = available.length > 0 && available.every(c => selected.has(c.key))
  const mismatch = (active && !sameTeam) || (saved && !sameGame)
  const issue = duration ? anchorIssue(anchors, duration) : null
  const fileName = decodeURIComponent(src.split('/').pop() || '').split(/[\\/]/).pop()

  function update(next: Partial<PreGameLink>) {
    setLink({ ...link, ...next })
    setError('')
    stop.current = undefined
    video.current?.pause()
    if (next.anchors) { setSelected(new Set()); setCurrent('') }
  }
  function addPoint() {
    const match = /^(\d{1,2}):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(clock.trim())
    if (!match || !video.current) return setError('Enter the remaining game clock as minutes and seconds, for example 12:43.')
    const clockRemainingMs = (Number(match[1]) * 60 + Number(match[2])) * 1000 + Number((match[3] ?? '').padEnd(3, '0'))
    const mediaTimeMs = Math.round(video.current.currentTime * 1000)
    const points = [...anchors, { period, clockRemainingMs, mediaTimeMs }].sort((a,b) => a.mediaTimeMs - b.mediaTimeMs)
    const problem = anchorIssue(points, duration)
    if (problem) return setError(problem)
    update({anchors:points})
    setClock('')
  }
  function jump(at: number, end?: number) {
    const el = video.current
    if (!el) return
    el.pause()
    stop.current = end
    el.currentTime = at
    if (end !== undefined) void el.play().catch(() => setError('Press play to preview this clip.'))
  }
  function apply() {
    try {
      const added = applyPreGame(link, duration, new Set(picked.map(c => c.key)), replace || !sameTeam || !sameGame)
      finish(added[0]?.start)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not link this game.') }
  }
  return <>
    <div className="grid gap-5 md:grid-cols-[1.15fr_1fr]">
      <section className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs text-text-secondary" title={fileName}>{fileName}</span>
          <Button variant="ghost" size="sm" className="shrink-0" onClick={changeVideo}>Change video</Button>
        </div>
        <video ref={video} className="aspect-video max-h-[29vh] w-full rounded-lg bg-black" src={src} controls playsInline
          aria-label="PreGame video" onLoadedMetadata={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onError={() => setFailed(true)} onTimeUpdate={e => {
            if (stop.current != null && e.currentTarget.currentTime >= stop.current) {
              e.currentTarget.pause()
              stop.current = undefined
            }
          }}/>
        {failed && <p role="alert" className="text-error">This recording could not be played. Choose another video.</p>}
        {game.media.length > 0 && <label className="block text-xs text-text-secondary">Which PreGame recording matches this file?
          <Select fullWidth className="mt-1" aria-label="Matching recording" value={mediaId ?? ''} onChange={e => {
            const media = game.media.find(m => m.id === e.target.value)
            update({mediaId: media?.id ?? null, anchors: media?.anchors ?? []})
          }}>
            <option value="">Different recording · align manually</option>
            {game.media.map((m,i) => <option key={m.id} value={m.id}>{m.name || 'Recording ' + (i+1)} · {m.anchors.length} {m.anchors.length === 1 ? 'point' : 'points'}</option>)}
          </Select>
        </label>}
        <div className="space-y-2 rounded-lg border border-border bg-surface-base p-3">
          <div className="flex items-center gap-2 font-medium"><Clock3 size={15} className="text-accent"/>Align the game clock</div>
          <p className="text-xs leading-relaxed text-text-secondary">Pause at a known moment and enter the clock remaining. Add points in each period and after stoppages to improve estimates.</p>
          <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); addPoint() }}>
            <Select aria-label="Period" value={period} onChange={e => setPeriod(Number(e.target.value))}>
              {periods.map(p => <option key={p} value={p}>P{p}</option>)}
            </Select>
            <input className={field + ' w-24 flex-1 tabular-nums'} aria-label="Game clock" placeholder="12:43" value={clock} onChange={e => setClock(e.target.value)}/>
            <Button type="submit" size="sm" variant="secondary" disabled={!duration || failed}><Plus size={14}/>Set point</Button>
          </form>
          <div className="flex max-h-24 flex-wrap gap-1 overflow-auto">{anchors.map((a,i) =>
            <div className="flex items-center rounded-md border border-border bg-surface-elevated text-xs" key={i}>
              <button className="px-2 tabular-nums hover:text-accent" onClick={() => jump(a.mediaTimeMs / 1000)}>P{a.period} · {gameClock(a.clockRemainingMs)} → {stamp(a.mediaTimeMs / 1000)}</button>
              <IconButton size="sm" aria-label={'Remove point ' + (i+1)} onClick={() => update({anchors: anchors.filter((_,n) => n !== i)})}><X size={12}/></IconButton>
            </div>)}</div>
          {(error || issue) && <p role="alert" className="text-xs text-error">{error || issue}</p>}
        </div>
      </section>
      <section className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">Suggested clips</h3>
          <span className="text-xs text-text-secondary">{available.length} ready · {visible.length} shown</span>
        </div>
        <label className="relative"><Search size={15} className="absolute left-2.5 top-2.5 text-text-tertiary"/>
          <input aria-label="Search PreGame plays" className={field + ' w-full pl-8'} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search play, player or note"/>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Select aria-label="Play type" value={kind} onChange={e => setKind(e.target.value)}>
            <option value="">All plays</option><option value="event">Events</option><option value="moment">Moments</option><option value="shift">Shifts</option><option value="penalty">Penalties</option>
          </Select>
          <Select aria-label="Filter by player" value={player} onChange={e => setPlayer(e.target.value)}>
            <option value="">All players</option>{game.roster.map(p => <option key={p.id} value={p.id}>{p.number && '#' + p.number} {p.name}</option>)}
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
          {(['before','after'] as const).map(key => <label key={key} className="flex items-center gap-1">
            <input className={field + ' w-16 !py-1'} type="number" min={0} max={60} aria-label={'Seconds ' + key} value={link[key]}
              onChange={e => update({[key]: Math.min(60,Math.max(0,Number(e.target.value)))})}/>s {key}</label>)}
          <Button size="sm" variant="ghost" disabled={!available.length} className="ml-auto" onClick={() => {
            const next = new Set(selected)
            available.forEach(c => all ? next.delete(c.key) : next.add(c.key))
            setSelected(next)
          }}>{all ? 'Clear shown' : 'Select ready'}</Button>
        </div>
        <div className="max-h-[37vh] min-h-32 flex-1 divide-y divide-border-subtle overflow-auto rounded-lg border border-border bg-surface-sunken">
          {!visible.length && <p className="p-4 text-sm text-text-secondary">{game.plays.length ? 'No plays match these filters.' : 'No plays recorded. You can still link the roster.'}</p>}
          {visible.map(({key, play, people, cut, imported}) => {
            const ready = 'start' in cut
            return <div key={key} className={'flex items-center gap-2 p-2.5 ' + (current === key ? 'bg-accent/10' : '')}>
              {imported ? <Check size={15} className="text-accent"/> : <input type="checkbox" aria-label={'Select ' + play.label}
                className="size-4 shrink-0 accent-accent" checked={ready && selected.has(key)} disabled={!ready}
                onChange={() => { const next = new Set(selected); if (next.has(key)) next.delete(key); else next.add(key); setSelected(next) }}/>}
              <button className="min-w-0 flex-1 text-left" onClick={() => {
                setCurrent(key)
                if (play.period != null) setPeriod(play.period)
                if (play.clockRemainingMs != null) setClock(gameClock(play.clockRemainingMs))
                if (ready) jump(cut.at)
              }}>
                <span className="block truncate font-medium">{play.label} <span className="ml-1 text-xs font-normal text-text-secondary">{clockLabel(play)}</span></span>
                {people && <span className="block truncate text-xs text-text-secondary">{people}</span>}
                {play.note && <span className="block text-xs text-text-secondary break-words">{play.note}</span>}
                <span className={'block text-xs ' + (ready ? 'text-accent' : 'text-text-tertiary')}>
                  {imported ? 'Already added' : ready ? stamp(cut.start) + ' – ' + stamp(cut.end) + ' · ' + cut.accuracy : cut.reason}
                </span>
              </button>
              {ready && <IconButton size="sm" aria-label={'Preview ' + play.label} onClick={() => { setCurrent(key); jump(cut.start, cut.end) }}><Play size={15}/></IconButton>}
            </div>
          })}
        </div>
        <p className="text-xs text-text-secondary">Click a play to fill in the clock. Check estimated times before adding clips. Editing points clears selections.</p>
      </section>
    </div>
    <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-elevated px-5 py-3">
      <div className="min-w-0 flex-1 text-xs text-text-secondary">
        {mismatch ? <label className="flex items-center gap-2 text-text-primary"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>Replace the project’s team and game link. Existing clips stay.</label>
          : sameGame && sameTeam ? <label className="flex items-center gap-2"><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)}/>Refresh roster and lines from this import</label>
          : <span>Link the team, roster and line assignments.</span>}
        <p className="mt-1">Saving the project includes all game notes. Your video stays local.</p>
      </div>
      <Button disabled={!duration || failed || !!issue || (!!mismatch && !confirmed)} onClick={apply}>
        {picked.length ? 'Add ' + picked.length + (picked.length === 1 ? ' clip' : ' clips') : 'Save game link'}
      </Button>
    </div>
  </>
}
