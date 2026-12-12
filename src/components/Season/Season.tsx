import Presentation from '../Presentation/Presentation'
import ProductionTools from './ProductionTools'
import { ProductionQueue, QueueStatus } from './ProductionQueue'
import ShowPlayer from './ShowPlayer'
import { useProductionStore } from '@/stores/productionStore'
import type { ProductionPlan } from '@/types/production'
import { MonitorPlay, ListVideo, Package } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, CalendarDays, Clapperboard, Film, FolderPlus, Pencil, Search, SlidersHorizontal, Users, X } from 'lucide-react'
import { Button, IconButton, Modal, toast } from '@/components/ui'
import type { SeasonGame, SeasonPick } from '@/types/season'
import Development from '@/components/Development/Development'
import SeasonExport from './SeasonExport'
import FilmFrame from './FilmFrame'
import PlayReview from './PlayReview'
import { emptyFilter, findPlays, gameFromFile, pickKey, restorePicks, type GameDetails, type SeasonFilter } from './library'
import { SEASON_SETTINGS_STORAGE, type SeasonSettings } from './seasonRestore'

const input = 'min-w-0 rounded-md border border-border bg-surface-sunken px-2 py-1.5 text-sm text-text-primary focus:border-accent'
const panel = 'rounded-xl border border-border-subtle bg-surface-base overflow-hidden'
const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort()
const tabs = { Games: CalendarDays, Plays: Film, Players: Users, Reel: Clapperboard, Presentation: MonitorPlay, Packages: Package, Queue: ListVideo }
export type Tab = keyof typeof tabs
function loadSettings(): SeasonSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SEASON_SETTINGS_STORAGE) || 'null')
    if (saved?.details && Array.isArray(saved.collections) && Array.isArray(saved.reel)) return saved
  } catch { /* Start with an empty index when browser storage is unavailable. */ }
  return { details: {}, collections: [], reel: [] }
}

function GameCard({ game, open, edit, browse, remove, locate, reconnect }: {
  game: SeasonGame, open: () => void, edit: (fields: Partial<GameDetails>) => void,
  browse: () => void, remove: () => void, locate: () => void, reconnect?: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [fields, setFields] = useState<Partial<GameDetails>>({})
  return <article className={panel} aria-label={game.name}>
    <div className="relative">
      <FilmFrame key={game.videoUrl} url={game.videoUrl} time={game.clips[0]?.start ?? 0} />
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/90 to-transparent p-3 pt-8 text-white">
        <div className="min-w-0">
          <div className="truncate text-xs">{[game.teamName, game.season].filter(Boolean).join(' · ')}</div>
          <h3 className="truncate text-base font-semibold">{game.opponent ? 'vs ' + game.opponent : game.name}</h3>
        </div>
        <strong className="shrink-0 text-lg tabular-nums">{game.score}</strong>
      </div>
    </div>
    <div className="space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 text-xs text-text-secondary">
          <p className="truncate font-medium" title={game.projectPath}>{game.name}</p>
          {game.date || 'Date unset'} · {game.clips.length} plays
        </div>
        <IconButton aria-label={'Edit game ' + game.name} onClick={() => {setFields({}); setEditing(!editing)}}><Pencil size={15}/></IconButton>
      </div>
      {editing ? <form className="grid grid-cols-2 gap-2" onSubmit={e => {e.preventDefault(); edit(fields); setEditing(false)}}>
        {(['opponent','score','date','season'] as const).map(key => <label key={key} className="text-xs capitalize">{key}
          <input className={input + ' block w-full'} type={key === 'date' ? 'date' : 'text'} maxLength={key === 'score' ? 12 : 80}
            value={fields[key] ?? game[key]} onChange={e => setFields({...fields, [key]: e.target.value})} />
        </label>)}
        <Button size="sm" type="submit">Save details</Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
        <button className="col-span-2 text-xs text-error" type="button" onClick={remove}>Remove from library</button>
      </form> : <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={browse}>View plays</Button>
        {reconnect ? <Button size="sm" onClick={reconnect}>Reconnect project</Button> :
          game.videoUrl ? <Button size="sm" variant="ghost" onClick={open}>Open project</Button>
          : <Button size="sm" onClick={locate}>Locate video</Button>}
      </div>}
    </div>
  </article>
}

export default function Season({ close, open, initial }: {initial: Tab, close: () => void, open: (file: string) => void}) {
  const [tab, setTab] = useState<Tab>(initial)
  const navigation = useRef<HTMLElement>(null)
  useEffect(() => {
    navigation.current?.closest('.overflow-y-auto')?.scrollTo(0,0)
  }, [tab])
  const [settings, setSettings] = useState(loadSettings)
  const [games, setGames] = useState<SeasonGame[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const playing = useProductionStore(state => state.jobs.find(j => j.id === state.playing))
  const queue = useProductionStore(state => state.queue)
  function submit(plan: ProductionPlan, preview:boolean) {
    queue(plan, preview ? 'preview' : 'folder')
    if (preview) setTab('Queue')
  }
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<SeasonFilter>(emptyFilter)
  const [name, setName] = useState('')
  const [expandedFilters, expandFilters] = useState(() => window.innerHeight >= 760)
  const filterCount = [filter.team, filter.season, filter.gameId, ...filter.tags].filter(Boolean).length
  const [limit, setLimit] = useState(24)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    try { localStorage.setItem(SEASON_SETTINGS_STORAGE, JSON.stringify(settings)) }
    catch { toast('error', 'Storage full. Changes will last only until you close the library.') }
  }, [settings])

  useEffect(() => {
    let stopped = false
    async function readGames() {
      setLoading(true)
      const files = await window.electronAPI.seasonProjects('list')
      const next: SeasonGame[] = []
      const failed: string[] = []
      for (const file of files) {
        if (stopped) return
        try {
          const result = await window.electronAPI.seasonGame(file)
          if (result) next.push(gameFromFile(file, result))
        } catch { failed.push(file) }
      }
      if (!stopped) { setGames(next); setErrors(failed) }
    }
    void readGames().catch(e => toast('error', String(e))).finally(() => { if (!stopped) setLoading(false) })
    return () => {stopped = true}
  }, [refresh])

  const connected = useMemo(() => new Set(games.map(({ id }) => id)), [games])
  const unavailable = useMemo(() => [...new Set([...errors, ...(settings.offlineIds ?? [])])].filter(id => !connected.has(id)), [connected, errors, settings.offlineIds])
  const all = useMemo(() => [...games, ...unavailable.flatMap(id => settings.snapshots?.[id] ?? [])]
    .map(g => ({ ...g, ...settings.details[g.id] })).sort((a,b) => b.date.localeCompare(a.date)), [games, settings.details, settings.snapshots, unavailable])
  const matches = useMemo(() => findPlays(all, filter), [all, filter])
  const picks = useMemo(() => restorePicks(all, settings.reel), [all, settings.reel])
  const missing = settings.reel.length - picks.length
  const tags = useMemo(() => unique(all.flatMap(g => g.clips.flatMap(c => c.tags))), [all])
  const teams = new Map(all.filter(g => g.teamId).map(g => [g.teamId, g.teamName]))
  function change(next: Partial<SeasonFilter>) { setFilter({...filter, ...next}); setLimit(24) }
  function reel(keys: string[]) { setSettings(s => ({...s, reel:keys})) }
  function add(items: SeasonPick[]) {
    const keys = items.filter(i => i.game.videoUrl).map(pickKey)
    reel([...new Set([...settings.reel, ...keys])])
    if (keys.length < items.length) toast('error', 'Offline plays were skipped. Locate the video in Games.')
  }
  async function update(action: 'add' | 'recent' | 'remove', file?: string) {
    try {
      await window.electronAPI.seasonProjects(action, file)
      if (action === 'remove' && file) setSettings(current => {
        const snapshots = { ...current.snapshots }
        delete snapshots[file]
        return { ...current, snapshots, offlineIds: current.offlineIds?.filter(id => id !== file) }
      })
      setRefresh(n => n+1)
    } catch (error) { toast('error', String(error)) }
  }
  async function locate(game: SeasonGame) {
    try {
      const result = await window.electronAPI.seasonGame(game.id, true)
      if (!result) return
      const located = gameFromFile(game.id, result)
      setGames(current => current.map(g => g.id === game.id ? located : g))
    } catch (error) { toast('error', String(error)) }
  }
  async function reconnect(id: string) {
    try {
      const file = await window.electronAPI.reconnectSeasonProject(id, settings.snapshots?.[id]?.clips.map(clip => clip.id) ?? [])
      if (!file) return
      setRefresh(n => n+1)
      toast('success', 'Season project reconnected.')
    } catch (error) { toast('error', String(error)) }
  }
  const grid = 'grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4'
  return <Modal open title="Season library" maxWidth="max-w-screen-xl !max-h-[94vh] [&>.overflow-y-auto]:!max-h-[calc(94vh-70px)]" onClose={() => {
    if (playing) useProductionStore.getState().play()
    else close()
  }}>
    {playing?.result && <ShowPlayer job={playing}/>}
    <div onDragOver={e => e.stopPropagation()} onDrop={e => {e.stopPropagation(); e.preventDefault()}} onKeyDown={e => e.stopPropagation()} className="space-y-3 px-5 pb-5 text-sm text-text-primary">
      <nav ref={navigation} aria-label="Season sections" className="sticky top-0 z-10 flex flex-wrap gap-1 border-b border-border-subtle bg-surface-elevated py-3">
        {(Object.keys(tabs) as Tab[]).map(t => {
          const Icon = tabs[t]
          return <Button key={t} variant={tab === t ? 'primary' : 'ghost'} aria-pressed={tab === t} size="sm"
            onClick={() => setTab(t)}><Icon size={15}/>{t}{t === 'Reel' && settings.reel.length ? ' · ' + settings.reel.length : ''}</Button>
        })}
      </nav>
      {tab !== 'Queue' && <QueueStatus open={() => setTab('Queue')}/>}
      {tab === 'Queue' ? <ProductionQueue/> : loading ? <p role="status">Reading saved games…</p> :
        tab === 'Presentation' ? <Presentation games={all} picks={picks} submit={submit}/> :
        tab === 'Packages' ? <ProductionTools games={all} picks={picks} submit={submit} loadReel={keys => {reel(keys); setTab('Reel')}}
          settings={settings} updateSettings={setSettings} projectIds={[...connected]} unavailable={unavailable}/> :
        tab === 'Games' ? <>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-base font-semibold">{all.length} games · {all.reduce((n,g) => n+g.clips.length,0)} plays</h3>
          <Button variant="ghost" size="sm" onClick={() => setRefresh(n => n+1)}>Refresh</Button>
          <Button variant="secondary" size="sm" onClick={() => void update('recent')}>Add recent projects</Button>
          <Button size="sm" onClick={() => void update('add')}><FolderPlus size={16}/>Add games</Button>
        </div>
        {!all.length && !unavailable.length && <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <Film className="mx-auto mb-3 text-accent"/>
          <h3 className="text-lg font-semibold">Build your season from saved projects</h3>
          <p className="mt-2 text-text-secondary">Choose one or more Replay Studio projects. Each game stays in its original folder.</p>
        </div>}
        {unavailable.filter(id => !settings.snapshots?.[id]).map(file => <div className="flex flex-wrap items-center gap-2" key={file}>
          <p className="min-w-0 flex-1 break-all">Project unavailable · {file}</p>
          <Button size="sm" onClick={() => void reconnect(file)}>Reconnect project</Button>
          <Button size="sm" variant="secondary" onClick={() => void update('remove', file)}>Remove from library</Button>
        </div>)}
        <div className={grid}>{all.map(game => <GameCard key={game.id} game={game}
          open={() => {close(); open(game.projectPath)}} locate={() => void locate(game)} remove={() => void update('remove', game.id)}
          reconnect={connected.has(game.id) ? undefined : () => void reconnect(game.id)}
          browse={() => {change({...emptyFilter, gameId:game.id}); setTab('Plays')}}
          edit={fields => setSettings({...settings, details:{...settings.details, [game.id]:{...settings.details[game.id], ...fields}}})}/>)}</div>
        <p className="text-xs text-text-tertiary">Dates start from project creation. Game details, collections and reel order stay on this computer. Save edits in the editor before refreshing.</p>
      </> : tab === 'Players' ? <Development games={all} addToReel={items => {add(items); setTab('Reel')}}/> : tab === 'Plays' ? <>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-w-48 flex-1 items-center gap-2"><Search size={16}/>
            <input type="search" className={input + ' w-full'} aria-label="Search season" placeholder="Player, opponent, play or note" value={filter.query} onChange={e => change({query:e.target.value})}/>
          </label>
          <Button size="sm" variant={expandedFilters ? 'secondary' : 'ghost'} aria-expanded={expandedFilters}
            aria-controls="season-filters" onClick={() => expandFilters(!expandedFilters)}>
            <SlidersHorizontal size={14}/>Filters{filterCount ? ' · ' + filterCount : ''}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => change(emptyFilter)}>Clear filters</Button>
        </div>
        <div id="season-filters" className={expandedFilters ? 'flex flex-wrap items-center gap-2' : 'hidden'}>
          {(['team','season','gameId'] as const).map(key =>
            <select key={key} aria-label={'Filter by ' + key} className={input + ' max-w-40'} value={filter[key]} onChange={e => change({[key]:e.target.value})}>
              <option value="">{key === 'team' ? 'All teams' : key === 'season' ? 'All seasons' : 'All games'}</option>
              {key === 'team' ? [...teams].map(([id,label]) => <option key={id} value={id}>{label}</option>) :
                key === 'gameId' ? all.map(g => <option key={g.id} value={g.id}>{g.date} {g.opponent || g.name}</option>) :
                unique(all.map(g => g.season)).map(s => <option key={s}>{s}</option>)}
            </select>)}
          <select className={input} aria-label="Season tag match" value={filter.match} onChange={e => change({match:e.target.value === 'all' ? 'all' : 'any'})}>
            <option value="all">Match all</option><option value="any">Match any</option>
          </select>
          <select className={input + ' max-w-56'} value="" aria-label="Add season tag" onChange={e => change({tags:[...filter.tags, e.target.value]})}>
            <option value="" disabled>Add tag…</option>{tags.filter(t => !filter.tags.includes(t)).map(t => <option key={t}>{t}</option>)}
          </select>
          {filter.tags.map(t => <Button key={t} size="sm" variant="secondary" onClick={() => change({tags:filter.tags.filter(v => v !== t)})}>{t}<X size={12}/></Button>)}
          <form className="ml-auto flex gap-2" onSubmit={e => {
            e.preventDefault()
            if (!name.trim()) return
            setSettings({...settings, collections:[...settings.collections, {name:name.trim(), filter}]})
            setName('')
          }}>
            <input className={input} placeholder="Collection name" aria-label="Season collection name" maxLength={60} value={name} onChange={e => setName(e.target.value)}/>
            <Button size="sm" variant="secondary" disabled={!name.trim() || settings.collections.some(c => c.name === name.trim())}>Save collection</Button>
          </form>
        </div>
        {!!settings.collections.length && <div className="flex flex-wrap gap-2">{settings.collections.map(c => <div key={c.name} className="flex items-center rounded-full bg-accent/10 px-3 text-xs text-accent">
          <button onClick={() => change(c.filter)}>{c.name}</button>
          <IconButton size="sm" aria-label={'Delete collection ' + c.name} onClick={() => setSettings({...settings, collections:settings.collections.filter(v => v !== c)})}><X size={12}/></IconButton>
        </div>)}</div>}
        <PlayReview matches={matches} reel={settings.reel} limit={limit} more={() => setLimit(n => n+24)}
          hasGames={!!all.length} games={() => setTab('Games')} reset={() => change(emptyFilter)} addAll={() => add(matches)}
          toggle={pick => {
            const id = pickKey(pick)
            if (settings.reel.includes(id)) reel(settings.reel.filter(key => key !== id))
            else add([pick])
          }}/>
      </> : <>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setTab('Packages')}>Save or load reel</Button>
          <Button size="sm" variant="secondary" onClick={() => setTab('Presentation')}>Open presentation studio</Button>
        </div>
        {missing > 0 && <div role="alert">{missing} saved plays unavailable. Reconnect the projects or <button className="text-accent" onClick={() => reel(picks.map(pickKey))}>remove missing plays</button>.</div>}
        {!picks.length && <div className="space-y-3 rounded-lg border border-dashed border-border py-8 text-center">
          <Clapperboard className="mx-auto text-accent"/>
          <h3 className="font-semibold">Choose plays for your reel</h3>
          <Button size="sm" onClick={() => setTab('Plays')}>Find plays</Button>
          <Button size="sm" variant="ghost" onClick={() => setTab('Players')}>Browse players</Button>
        </div>}
        {picks.map(({game,clip},index) => {
          const key = pickKey({game,clip})
          const move = (offset:number) => {
            const order = [...settings.reel]
            const from = order.indexOf(key)
            const to = order.indexOf(pickKey(picks[index+offset]))
            ;[order[from],order[to]] = [order[to],order[from]]
            reel(order)
          }
          return <div key={key} className="flex items-center gap-3 border-b border-border-subtle pb-2">
            <span className="tabular-nums text-text-tertiary">{index+1}</span>
            <div className="w-24"><FilmFrame url={game.videoUrl} time={clip.start}/></div>
            <div className="min-w-0 flex-1"><h3 className="truncate font-semibold">{clip.name}</h3>
              <p className="truncate text-xs text-text-secondary">{game.date} · {game.opponent || game.name} · {game.videoUrl ? (clip.end-clip.start).toFixed(1)+'s' : 'Offline'}</p></div>
            <IconButton aria-label="Move play up" disabled={!index} onClick={() => move(-1)}><ArrowUp size={16}/></IconButton>
            <IconButton aria-label="Move play down" disabled={index === picks.length-1} onClick={() => move(1)}><ArrowDown size={16}/></IconButton>
            <IconButton aria-label="Remove play" onClick={() => reel(settings.reel.filter(id => id !== key))}><X size={16}/></IconButton>
          </div>
        })}
        {!!picks.length && !missing && (picks.every(p => p.game.videoUrl) ? <SeasonExport items={picks}/> : <p>Locate offline videos in Games before exporting.</p>)}
      </>}
    </div>
  </Modal>
}
