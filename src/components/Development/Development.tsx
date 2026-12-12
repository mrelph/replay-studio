import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ChartNoAxesColumnIncreasing, Clapperboard, Columns2, Film, Plus, UserRound, X } from 'lucide-react'
import { createClipThumbnailLoader } from '@/components/Clips/clipThumbnails'
import { Badge, Button, Select } from '@/components/ui'
import { FEEDBACK_CLASSIFICATIONS, type FeedbackClassification } from '@/types/feedback'
import type { SeasonGame, SeasonPick } from '@/types/season'
import { formatTimelineTime } from '@/utils/timelineViewport'
import { playerLabel, type RosterPlayer } from '@/utils/rosterImport'
import Comparison from './Comparison'
import DevelopmentJournal from './DevelopmentJournal'
import { developmentClips, developmentScopes, gameCoachingEntries, gameLabel, matchesSkill, skillBreakdown, type DevelopmentClip, type DevelopmentScope } from './developmentModel'
import { developmentReport, downloadDevelopmentReport } from './developmentReport'
import { EMPTY_JOURNAL, journalKey, useDevelopmentStore } from './developmentStore'

type ThumbnailObserver = ReturnType<typeof createClipThumbnailLoader>

function FilmstripClip({ pick, observe, active, onSelect }: {
  pick: DevelopmentClip
  observe: ThumbnailObserver | undefined
  active: boolean
  onSelect: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [frame, setFrame] = useState<{ observe: ThumbnailObserver; time: number; src: string }>()
  const midpoint = (pick.clip.start + pick.clip.end) / 2
  const src = frame && frame.observe === observe && frame.time === midpoint ? frame.src : undefined
  useEffect(() => {
    if (observe && ref.current) return observe(ref.current, midpoint, (src) => setFrame(src ? { observe, time: midpoint, src } : undefined))
  }, [observe, midpoint])

  return (
    <button
      type="button" ref={ref} onClick={onSelect} aria-pressed={active} title={pick.clip.name}
      className={`w-36 shrink-0 overflow-hidden rounded-md border text-left text-text-primary hover:border-accent focus-visible:outline-accent ${active ? 'border-accent bg-accent-subtle' : 'border-border bg-surface-sunken'}`}
    >
      <span className="relative grid aspect-video place-items-center overflow-hidden bg-surface-elevated">
        {src ? <img className="absolute inset-0 h-full w-full object-cover" src={src} alt="" /> : <Film size={18} className="text-text-tertiary" aria-hidden="true" />}
        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 font-mono text-[10px] text-white">{formatTimelineTime(pick.clip.end - pick.clip.start, 1)}</span>
      </span>
      <span className="block space-y-0.5 p-2">
        <span className="block truncate text-xs font-semibold">{pick.clip.name}</span>
        <span className="block truncate text-[11px] text-text-secondary">{[pick.game.date, gameLabel(pick.game)].filter(Boolean).join(' · ')}</span>
        {pick.classification && <Badge variant={pick.classification === 'Positive' ? 'success' : 'default'}>{pick.classification}</Badge>}
      </span>
    </button>
  )
}

function ClipPreview({ pick, onClose, addToReel }: { pick: DevelopmentClip; onClose: () => void; addToReel: (items: SeasonPick[]) => void }) {
  const { game, clip, skills } = pick
  const [failed, setFailed] = useState(false)
  return (
    <div className="mt-3 grid min-w-0 items-start gap-4 rounded-md border border-border-subtle bg-surface-sunken p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {game.videoUrl && !failed ? (
        <video
          controls playsInline preload="auto" aria-label={clip.name} src={game.videoUrl}
          className="aspect-video max-h-64 w-full rounded bg-black object-contain"
          onError={() => setFailed(true)}
          onLoadedMetadata={(event) => { event.currentTarget.currentTime = clip.start }}
          onPlay={(event) => {
            const video = event.currentTarget
            if (video.currentTime < clip.start || video.currentTime >= clip.end) video.currentTime = clip.start
          }}
          onTimeUpdate={(event) => {
            const video = event.currentTarget
            if (!video.paused && video.currentTime >= clip.end) video.pause()
          }}
        />
      ) : <p role="status" className="py-3 text-sm text-text-secondary">{failed ? 'Source video could not be played.' : 'Source video is offline.'}</p>}
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-2">
          <h4 className="min-w-0 break-words text-sm font-semibold text-text-primary">{clip.name}</h4>
          <Button type="button" variant="ghost" size="sm" aria-label="Close clip preview" onClick={onClose}><X size={16} /></Button>
        </div>
        <p className="text-xs text-text-secondary">{formatTimelineTime(clip.start, 1)} – {formatTimelineTime(clip.end, 1)}</p>
        {skills.length > 0 && <p className="mt-2 break-words text-xs text-text-secondary">{skills.join(' · ')}</p>}
        {clip.notes && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-text-primary">{clip.notes}</p>}
        <Button className="mt-3" type="button" variant="secondary" size="sm" disabled={!game.videoUrl} onClick={() => addToReel([{ game, clip }])}>
          <Plus size={14} /> Add to reel
        </Button>
      </div>
    </div>
  )
}

function PlayerPage({ scope, player, addToReel }: { scope: DevelopmentScope; player: RosterPlayer; addToReel: (items: SeasonPick[]) => void }) {
  const [skill, setSkill] = useState<string | null>(null)
  const [classification, setClassification] = useState<FeedbackClassification | ''>('')
  const [focusedId, setFocusedId] = useState('')
  const [showComparison, setShowComparison] = useState(false)
  const clips = useMemo(() => developmentClips(scope, player), [scope, player])
  const history = useMemo(() => gameCoachingEntries(scope, player), [scope, player])
  const skills = useMemo(() => skillBreakdown(clips), [clips])
  const observers = useMemo(() => new Map([...new Set(scope.games.map(({ videoUrl }) => videoUrl).filter(Boolean))].map((url) => (
    [url, createClipThumbnailLoader(url)] as const
  ))), [scope.games])
  const bySkill = clips.filter((clip) => matchesSkill(clip, skill))
  const filtered = bySkill.filter((clip) => !classification || clip.classification === classification)
  const focused = filtered.find(({ id }) => id === focusedId)
  const journalId = journalKey(scope.id, player.tag)
  const journal = useDevelopmentStore((state) => state.journals[journalId] ?? EMPTY_JOURNAL)
  const name = playerLabel(player)
  const positive = clips.filter((entry) => entry.classification === 'Positive').length
  const improvement = clips.filter((entry) => entry.classification === 'Improvement').length
  const gameCount = new Set(clips.map(({ game }) => game.id)).size

  return (
    <article className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-surface-base px-4 py-3">
        <div className="min-w-0">
          <h2 className="break-words text-xl font-semibold text-text-primary">{name}</h2>
          <p className="mt-1 text-sm text-text-secondary">{[player.position, `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}`, `${gameCount} ${gameCount === 1 ? 'game' : 'games'}`].filter(Boolean).join(' · ')}</p>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => downloadDevelopmentReport(name, developmentReport(name, scope.label, clips, journal, history))}>
          <ArrowDownToLine size={14} /> Download report
        </Button>
      </header>
      <section className="min-w-0 rounded-lg border border-border bg-surface-base p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><ChartNoAxesColumnIncreasing size={16} className="text-accent" /> Skill breakdown</h3>
        {skills.length > 0 ? (
          <table className="mt-2 w-full text-left text-xs text-text-secondary">
            <thead><tr className="border-b border-border-subtle">
              {['Skill', 'Positive', 'Improvement', 'Clips'].map((heading) => <th scope="col" key={heading} className="px-2 py-1.5 font-medium">{heading}</th>)}
            </tr></thead>
            <tbody>
              {[{ id: null, label: 'All skills', positive, improvement, total: clips.length }, ...skills].map((entry) => (
                <tr key={entry.id === null ? 'all' : `skill-${entry.id}`} className={`border-b border-border-subtle last:border-b-0 ${skill === entry.id ? 'bg-accent-subtle' : ''}`}>
                  <th scope="row" className="font-medium"><button className="w-full px-2 py-1.5 text-left text-text-primary hover:text-accent" type="button" aria-pressed={skill === entry.id} onClick={() => setSkill(entry.id)}>{entry.label}</button></th>
                  <td className="px-2 tabular-nums text-success">{entry.positive}</td>
                  <td className="px-2 tabular-nums text-text-primary">{entry.improvement}</td>
                  <td className="px-2 tabular-nums">{entry.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="mt-2 text-sm text-text-secondary">Tag clips with this player in a season game to build a skill breakdown.</p>}
      </section>
      {clips.length > 0 && (
        <section className="min-w-0 rounded-lg border border-border bg-surface-base p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><Clapperboard size={16} className="text-accent" /> Filmstrip</h3>
            <Select aria-label="Clip classification" value={classification} onChange={(event) => setClassification(event.target.value as FeedbackClassification | '')}>
              <option value="">All classifications</option>
              {FEEDBACK_CLASSIFICATIONS.map((entry) => <option value={entry} key={entry}>{entry}</option>)}
            </Select>
          </div>
          {filtered.length > 0 ? (
            <div className="mt-3 flex min-w-0 items-stretch gap-2 overflow-x-auto pb-2" aria-label="Player clips">
              {filtered.map((pick) => <FilmstripClip key={pick.id} pick={pick} observe={observers.get(pick.game.videoUrl)} active={focusedId === pick.id} onSelect={() => setFocusedId(pick.id)} />)}
            </div>
          ) : <p className="mt-3 text-sm text-text-secondary">No clips match the selected skill and classification.</p>}
          {focused && <ClipPreview key={JSON.stringify([focused.id, focused.game.videoUrl])} pick={focused} onClose={() => setFocusedId('')} addToReel={addToReel} />}
        </section>
      )}
      {clips.length > 1 && (
        <section className="min-w-0 rounded-lg border border-border bg-surface-base p-4">
          <button type="button" aria-expanded={showComparison} onClick={() => setShowComparison(!showComparison)} className="flex w-full items-center justify-between gap-2 text-left text-sm font-semibold text-text-primary hover:text-accent">
            <span className="flex items-center gap-2"><Columns2 size={16} className="text-accent" /> Before and after</span>
            {showComparison ? <X size={16} /> : <Plus size={16} />}
          </button>
          {showComparison && <Comparison clips={bySkill} />}
        </section>
      )}
      <DevelopmentJournal journal={journal} journalId={journalId} games={scope.games} history={history} />
    </article>
  )
}

export default function Development({ games, addToReel }: { games: SeasonGame[]; addToReel: (items: SeasonPick[]) => void }) {
  const scopes = useMemo(() => developmentScopes(games), [games])
  const [scopeId, setScopeId] = useState('')
  const [playerTag, setPlayerTag] = useState('')
  const scope = scopes.find(({ id }) => id === scopeId) ?? scopes.find(({ players }) => players.length > 0) ?? scopes[0]
  const player = scope?.players.find(({ tag }) => tag === playerTag) ?? scope?.players[0]

  if (!scope) return <p className="rounded-lg border border-border bg-surface-base p-4 text-sm text-text-secondary">Import a game with a team profile and roster to start tracking player development.</p>

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid gap-3 rounded-lg border border-border bg-surface-base p-3 sm:grid-cols-2">
        <label className="block min-w-0 space-y-1 text-xs font-medium text-text-secondary">
          <span>Team season</span>
          <Select className="w-full" value={scope.id} onChange={(event) => { setScopeId(event.target.value); setPlayerTag('') }}>
            {scopes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </label>
        <label className="block min-w-0 space-y-1 text-xs font-medium text-text-secondary">
          <span className="flex items-center gap-1"><UserRound size={13} /> Player</span>
          <Select className="w-full" value={player?.tag ?? ''} disabled={!player} onChange={(event) => setPlayerTag(event.target.value)}>
            {!player && <option value="">No roster players</option>}
            {scope.players.map((entry) => <option value={entry.tag} key={entry.tag}>{playerLabel(entry)}</option>)}
          </Select>
        </label>
      </div>
      {player ? <PlayerPage key={journalKey(scope.id, player.tag)} scope={scope} player={player} addToReel={addToReel} /> : (
        <p className="rounded-lg border border-border bg-surface-base p-4 text-sm text-text-secondary">Import a game with a roster for this team season.</p>
      )}
    </div>
  )
}
