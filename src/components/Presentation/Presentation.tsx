import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown, ArrowUp, Clapperboard, Columns2, Film, GripVertical, ImagePlus, LayoutTemplate, ListVideo,
  MessageSquare, MonitorPlay, Plus, Save, Spline, Trash2, Upload,
} from 'lucide-react'
import { Button, IconButton, Select, toast } from '@/components/ui'
import FilmFrame from '@/components/Season/FilmFrame'
import { pickKey } from '@/components/Season/library'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import type { ProductionPlan } from '@/types/production'
import type { SeasonGame, SeasonPick } from '@/types/season'
import { importLogo } from '@/utils/graphicAssets'
import type { SlideBrand } from './cards'
import { DiagramEditor, SlidePreview } from './SlidePreview'
import {
  BRAND, CARD_SECONDS_MAX, ITEM_LABELS, isPlayable, itemSeconds, itemTitle, makeProductionPlan, moveItem,
  newItem, newStoryboard, readDraft, readSaved, sourceIndex, writeDraft, writeSaved, type Item, type Storyboard,
} from './storyboard'

const FIELD = 'min-w-0 rounded-md border border-border bg-surface-sunken px-2.5 py-1.5 text-sm text-text-primary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'
const SECTION = 'min-w-0 rounded-xl border border-border bg-surface-base p-3.5'
const ICON = {
  opening: LayoutTemplate, chapter: Clapperboard, play: Film,
  diagram: Spline, discussion: MessageSquare, comparison: Columns2,
}
const cards = ['opening', 'chapter', 'diagram', 'discussion'] as const

function gameLabel(game: SeasonGame) {
  return [game.date, game.opponent ? 'vs ' + game.opponent : game.name].filter(Boolean).join(' · ')
}

function clipOptions(games: SeasonGame[], exclude?: string) {
  return games.map(game => {
    const usable = game.clips.map(clip => ({ game, clip })).filter(pick => isPlayable(pick) && pickKey(pick) !== exclude)
    if (!usable.length) return null
    return <optgroup key={game.id} label={gameLabel(game)}>
      {usable.map(pick => <option key={pick.clip.id} value={pickKey(pick)}>{pick.clip.name || 'Untitled clip'}</option>)}
    </optgroup>
  })
}

function SourceField({ label, value, games, sources, exclude, change }: {
  label: string; value: string; games: SeasonGame[]; sources: Map<string, SeasonPick>; exclude?: string; change: (key: string) => void
}) {
  const missing = value && !isPlayable(sources.get(value))
  return <label className="grid min-w-0 gap-1 text-xs text-text-secondary">{label}
    <Select value={value} onChange={event => change(event.target.value)} className="min-w-0 w-full !text-sm">
      <option value="">Choose clip…</option>
      {missing && <option value={value}>{sources.get(value)?.clip.name || 'Missing clip'} · unavailable</option>}
      {clipOptions(games, exclude)}
    </Select>
  </label>
}

function ClipPreview({ pick, label }: { pick?: SeasonPick; label?: string }) {
  const caption = [label, pick ? gameLabel(pick.game) : 'Clip unavailable'].filter(Boolean).join(' · ')
  return <div className="min-w-0 overflow-hidden rounded-lg border border-border">
    <FilmFrame key={pick ? pickKey(pick) + pick.game.videoUrl : 'empty'} url={pick?.game.videoUrl ?? ''} time={pick?.clip.start ?? 0} />
    <p className="truncate border-t border-border px-2 py-1.5 text-xs text-text-secondary" title={caption}>{caption}</p>
  </div>
}

function StoryItemEditor({ item, brand, games, sources, update }: {
  item: Item; brand: SlideBrand; games: SeasonGame[]; sources: Map<string, SeasonPick>; update: (item: Item) => void
}) {
  const [previewDiagram, setPreviewDiagram] = useState(false)
  const [duration, setDuration] = useState<string>()
  const isCard = item.kind !== 'play' && item.kind !== 'comparison'
  const title = itemTitle(item, sources)
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">{ITEM_LABELS[item.kind]} details</h3>
      {item.kind === 'diagram' && <Button variant="secondary" size="sm" onClick={() => setPreviewDiagram(!previewDiagram)}>
        {previewDiagram ? 'Edit diagram' : 'Preview slide'}
      </Button>}
    </div>
    {item.kind === 'play' ? <ClipPreview pick={sources.get(item.source)}/>
      : item.kind === 'comparison' ? <div className="grid grid-cols-2 gap-2">
        <ClipPreview pick={sources.get(item.left)} label="Left · audio"/>
        <ClipPreview pick={sources.get(item.right)} label="Right"/>
      </div>
      : item.kind === 'diagram' && item.scene && !previewDiagram ? <DiagramEditor scene={item.scene} update={scene => update({ ...item, scene })}/>
      : <SlidePreview card={{ ...item, title }} brand={brand}/>}
    <label className="grid gap-1 text-xs text-text-secondary">Slide title
      <input className={FIELD} maxLength={120} value={item.title} placeholder={title}
        onChange={event => update({ ...item, title: event.target.value })}/>
    </label>
    {item.kind === 'play' && <SourceField label="Source clip" value={item.source} {...{ games, sources }}
      change={source => update({ ...item, source })}/>}
    {item.kind === 'comparison' && <>
      <div className="grid gap-2 sm:grid-cols-2">
        <SourceField label="Left clip" value={item.left} exclude={item.right} {...{ games, sources }}
          change={left => update({ ...item, left })}/>
        <SourceField label="Right clip" value={item.right} exclude={item.left} {...{ games, sources }}
          change={right => update({ ...item, right })}/>
      </div>
      <p className="text-xs text-text-secondary">Clips start together at their in-points and end when the shorter clip ends. The left clip supplies audio.</p>
    </>}
    {isCard && <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_104px]">
      <label className="grid gap-1 text-xs text-text-secondary">{item.kind === 'discussion' ? 'Discussion prompt' : 'Subtitle'}
        <textarea className={FIELD + ' resize-y'} rows={2} maxLength={280} value={item.subtitle} onChange={event => update({ ...item, subtitle: event.target.value })}/>
      </label>
      <label className="grid content-start gap-1 text-xs text-text-secondary">Duration (sec)
        <input type="number" min={1} max={CARD_SECONDS_MAX} step="any" className={FIELD} value={duration ?? item.seconds}
          onChange={event => {
            const seconds = event.currentTarget.valueAsNumber
            setDuration(event.currentTarget.value)
            if (seconds >= 1 && seconds <= CARD_SECONDS_MAX) update({ ...item, seconds })
          }} onBlur={event => {
            const seconds = event.currentTarget.valueAsNumber
            if (Number.isFinite(seconds) && seconds !== item.seconds) {
              update({ ...item, seconds: Math.max(1, Math.min(CARD_SECONDS_MAX, seconds)) })
            }
            setDuration(undefined)
          }}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}/>
      </label>
    </div>}
    <label className="flex items-center gap-2 text-xs text-text-secondary">
      <input type="checkbox" className="accent-accent" checked={item.pauseAfter} onChange={event => update({ ...item, pauseAfter: event.target.checked })}/>
      Pause for discussion during playback
    </label>
  </div>
}

export default function Presentation({ games, picks, submit }: {
  games: SeasonGame[]; picks: SeasonPick[]; submit: (plan: ProductionPlan, preview: boolean) => void
}) {
  const team = useTeamProfileStore(state => state.active)
  const initialBrand = team?.graphics ?? games.find(g => g.graphics)?.graphics ?? { ...BRAND, team: games.find(game => game.teamName)?.teamName ?? '' }
  const [draft, setDraft] = useState(() => readDraft(initialBrand))
  const [saved, setSaved] = useState(readSaved)
  const [selected, select] = useState(() => draft.items[0]?.id ?? '')
  const [dragging, setDragging] = useState('')
  const [target, setTarget] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [addedClip, setAddedClip] = useState('')
  const logoInput = useRef<HTMLInputElement>(null)
  const sources = useMemo(() => sourceIndex(games), [games])
  const items = draft.items
  const item = items.find(row => row.id === selected)
  const availableClips = [...sources.values()].filter(isPlayable).length
  const savedPicks = picks.filter(isPlayable)
  const total = items.reduce((seconds, row) => seconds + itemSeconds(row, sources), 0)
  const gameCount = new Set(items.flatMap(row => {
    const keys = row.kind === 'play' ? [row.source] : row.kind === 'comparison' ? [row.left, row.right] : []
    return keys.flatMap(key => sources.get(key)?.game.id ?? [])
  })).size

  useEffect(() => {
    try { writeDraft(draft) }
    catch { setError('Could not keep your working draft on this computer.') }
  }, [draft])

  function load(next: Storyboard) {
    setDraft(next)
    select(next.items[0]?.id ?? '')
    setStatus('')
    setError('')
  }

  function save(copy = false) {
    const name = draft.name.trim()
    if (!name) return
    const board = { ...draft, name, id: copy ? crypto.randomUUID() : draft.id }
    const next = [board, ...saved.filter(story => story.id !== board.id)]
    try {
      writeSaved(next)
      setSaved(next)
      setDraft(board)
      setError('')
      setStatus('Storyboard saved')
    } catch { setError('Could not save the storyboard. Check available storage and try again.') }
  }

  function add(rows: Item[]) {
    if (!rows.length) return
    const index = items.findIndex(row => row.id === selected)
    const at = index < 0 ? items.length : index + 1
    setDraft({ ...draft, items: [...items.slice(0, at), ...rows, ...items.slice(at)] })
    select(rows[rows.length - 1].id)
    setStatus('')
    setError('')
  }

  function reorder(id: string, index: number) {
    const next = moveItem(items, id, index)
    if (next === items) return
    setDraft({ ...draft, items: next })
    setStatus(`Moved to slide ${index + 1} of ${next.length}`)
  }

  function remove(id: string) {
    const index = items.findIndex(row => row.id === id)
    const next = items.filter(row => row.id !== id)
    setDraft({ ...draft, items: next })
    if (selected === id) select(next[Math.min(index, next.length - 1)]?.id ?? '')
    setStatus('Slide removed')
  }

  function run(preview: boolean) {
    try {
      const plan = makeProductionPlan(draft, sources)
      setError('')
      submit(plan, preview)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not prepare the presentation.')
    }
  }

  function changeBrand(brand: Partial<SlideBrand>) {
    setDraft(current => ({ ...current, brand: { ...current.brand, ...brand } }))
  }

  return <section aria-label="Coaching presentation" className="space-y-3">
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-border pb-3">
      <div className="min-w-48 flex-1">
        <h2 className="flex items-center gap-2 text-base font-semibold"><ListVideo size={18} className="text-accent"/> Coaching presentation</h2>
        <p className="mt-1 text-xs text-text-secondary">
          {items.length} {items.length === 1 ? 'slide' : 'slides'} · {gameCount} {gameCount === 1 ? 'game' : 'games'} · ~{Math.round(total)} sec before timing edits
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={!items.length} onClick={() => run(false)}><Clapperboard size={15}/> Export MP4</Button>
        <Button disabled={!items.length} onClick={() => run(true)}><MonitorPlay size={16}/> Present</Button>
      </div>
    </header>
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid min-w-40 flex-1 gap-1 text-xs text-text-secondary">Storyboard name
        <input className={FIELD} placeholder="Name this presentation" maxLength={120} value={draft.name}
          onChange={event => setDraft({ ...draft, name: event.target.value })}/>
      </label>
      <Button variant="secondary" disabled={!draft.name.trim()} onClick={() => save()}><Save size={14}/> Save storyboard</Button>
      <Button variant="ghost" onClick={() => load(newStoryboard(initialBrand))}><Plus size={15}/> New</Button>
      {saved.length > 0 && <Select value="" aria-label="Open saved storyboard" onChange={event => {
        const board = saved.find(story => story.id === event.target.value)
        if (board) load(board)
      }} className="max-w-52">
        <option value="" disabled>Open saved…</option>
        {saved.map(story => <option value={story.id} key={story.id}>{story.name}</option>)}
      </Select>}
      {saved.some(story => story.id === draft.id) && <Button variant="ghost" disabled={!draft.name.trim()} onClick={() => save(true)}>Save a copy</Button>}
    </div>
    <div className="grid items-start gap-3 md:grid-cols-[minmax(250px,0.8fr)_minmax(0,1.35fr)]">
      <div className={SECTION + ' space-y-2.5'}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Storyboard</h3>
          <span id="storyboard-reorder" className="text-[11px] text-text-secondary">Drag or use arrow keys to reorder</span>
        </div>
        <ol aria-label="Slide order" className="space-y-1.5">
          {items.map((row, index) => {
            const Mark = ICON[row.kind]
            const title = itemTitle(row, sources)
            const duration = itemSeconds(row, sources)
            const warning = duration === 0 || row.kind === 'comparison' && row.left === row.right
            return <li key={row.id} onDragOver={event => {
              if (!dragging) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setTarget(row.id)
            }} onDrop={event => {
              if (!dragging) return
              event.preventDefault()
              reorder(dragging, index)
              select(dragging)
              setDragging('')
              setTarget('')
            }} className={`flex min-w-0 items-center gap-1 rounded-lg border p-1 ${target === row.id && dragging !== row.id
              ? 'border-accent ring-1 ring-accent' : row.id === selected ? 'border-accent/60 bg-accent-subtle' : 'border-border-subtle bg-surface-elevated'}${row.id === dragging ? ' opacity-60' : ''}`}>
              <IconButton size="sm" aria-label={'Reorder ' + title} aria-describedby="storyboard-reorder" title="Drag or use the Up and Down arrow keys"
                draggable className="shrink-0 cursor-grab active:cursor-grabbing"
                onDragStart={event => {
                  event.dataTransfer.setData('text/plain', row.id)
                  event.dataTransfer.effectAllowed = 'move'
                  setDragging(row.id)
                }} onDragEnd={() => { setDragging(''); setTarget('') }}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  reorder(row.id, index + (event.key === 'ArrowUp' ? -1 : 1))
                }} onClick={() => select(row.id)}><GripVertical size={15}/></IconButton>
              <button type="button" onClick={() => select(row.id)} aria-pressed={row.id === selected}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 text-left hover:text-accent focus-visible:outline-accent">
                <Mark size={16} className={warning ? 'shrink-0 text-warning' : 'shrink-0 text-accent'} aria-hidden="true"/>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={title}>{title}</span>
                  <span className={warning ? 'text-xs text-warning' : 'text-xs text-text-secondary'}>
                    {ITEM_LABELS[row.kind]} · {warning ? 'Needs a clip' : `${Number(duration.toFixed(1))}s`}{row.pauseAfter && ' · Pause'}
                  </span>
                </span>
              </button>
            </li>
          })}
        </ol>
        {!items.length && <p className="rounded-md border border-dashed border-border px-3 py-5 text-center text-sm text-text-secondary">
          Add a clip or card to start the presentation.
        </p>}
        <div className="space-y-2 border-t border-border-subtle pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {cards.map(kind => {
              const Mark = ICON[kind]
              return <Button key={kind} size="sm" variant="secondary" type="button" onClick={() => add([newItem(kind)])}>
                <Mark size={13}/>{ITEM_LABELS[kind]}
              </Button>
            })}
            <Button size="sm" variant="secondary" type="button" disabled={availableClips < 2} onClick={() => add([newItem('comparison')])}>
              <Columns2 size={13}/>Comparison
            </Button>
          </div>
          <div className="flex gap-1.5">
            <Select aria-label="Choose clip to add" value={addedClip} disabled={!availableClips} className="min-w-0 flex-1 !text-xs"
              onChange={event => setAddedClip(event.target.value)}>
              <option value="">Choose game clip…</option>
              {clipOptions(games)}
            </Select>
            <Button variant="secondary" size="sm" disabled={!isPlayable(sources.get(addedClip))} onClick={() => {
              add([newItem('play', '', addedClip)])
              setAddedClip('')
            }}><Plus size={13}/> Add clip</Button>
          </div>
          {!!savedPicks.length && <Button size="sm" variant="ghost" onClick={() => add(savedPicks.map(pick => newItem('play', '', pickKey(pick))))}>
            <Plus size={13}/> Add {savedPicks.length} reel {savedPicks.length === 1 ? 'clip' : 'clips'}
          </Button>}
        </div>
      </div>
      <div className={SECTION + ' space-y-3'}>
        {item ? <>
          <StoryItemEditor key={item.id} {...{ item, games, sources }} brand={draft.brand} update={changed => {
            setDraft(current => ({ ...current, items: current.items.map(row => row.id === changed.id ? changed : row) }))
          }}/>
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border-subtle pt-2">
            <Button size="sm" variant="ghost" disabled={items[0]?.id === item.id}
              onClick={() => reorder(item.id, items.indexOf(item) - 1)}><ArrowUp size={13}/> Move up</Button>
            <Button size="sm" variant="ghost" disabled={items[items.length - 1]?.id === item.id}
              onClick={() => reorder(item.id, items.indexOf(item) + 1)}><ArrowDown size={13}/> Move down</Button>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => remove(item.id)}><Trash2 size={13}/> Remove slide</Button>
          </div>
        </> : <p className="text-sm text-text-secondary">Select a slide to edit it.</p>}
        <details className="border-t border-border-subtle pt-2">
          <summary className="cursor-pointer py-1 text-sm font-semibold">Branding and playback settings</summary>
          <div className="mt-2 space-y-2.5">
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid min-w-36 flex-1 gap-1 text-xs text-text-secondary">Team name
                <input className={FIELD} maxLength={48} value={draft.brand.team} onChange={event => changeBrand({ team: event.target.value })}/>
              </label>
              <label className="grid gap-1 text-xs text-text-secondary">Primary
                <input className="h-8 w-12 cursor-pointer rounded-md border border-border bg-surface-sunken p-1" type="color" value={draft.brand.primary}
                  onChange={event => changeBrand({ primary: event.target.value })}/>
              </label>
              <label className="grid gap-1 text-xs text-text-secondary">Accent
                <input className="h-8 w-12 cursor-pointer rounded-md border border-border bg-surface-sunken p-1" type="color" value={draft.brand.accent}
                  onChange={event => changeBrand({ accent: event.target.value })}/>
              </label>
              <Button size="sm" variant="secondary" className="h-8" onClick={() => logoInput.current?.click()}><ImagePlus size={14}/>{draft.brand.logo ? 'Replace logo' : 'Add logo'}</Button>
              {draft.brand.logo && <IconButton size="sm" aria-label="Remove logo" onClick={() => changeBrand({ logo: '' })}><Trash2 size={13}/></IconButton>}
              <input ref={logoInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) void importLogo(file).then(logo => changeBrand({ logo })).catch((cause: unknown) => {
                  toast('error', cause instanceof Error ? cause.message : 'Could not use this logo.')
                })
              }}/>
            </div>
            {team && <Button size="sm" variant="ghost" onClick={() => changeBrand(team.graphics)}>
              <Upload size={13}/> Use active team branding
            </Button>}
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid gap-1 text-xs text-text-secondary">Transitions
                <Select value={draft.transitions} onChange={event => setDraft({ ...draft, transitions: event.target.value === 'dip' ? 'dip' : 'cut' })}>
                  <option value="cut">Straight cuts</option><option value="dip">Dip to black</option>
                </Select>
              </label>
              <label className="flex min-h-8 items-center gap-1.5 text-xs text-text-secondary">
                <input type="checkbox" className="accent-accent" checked={draft.drawings} onChange={event => setDraft({ ...draft, drawings: event.target.checked })}/> Drawings
              </label>
              <label className="flex min-h-8 items-center gap-1.5 text-xs text-text-secondary">
                <input type="checkbox" className="accent-accent" checked={draft.narration} onChange={event => setDraft({ ...draft, narration: event.target.checked })}/> Narration
              </label>
            </div>
          </div>
        </details>
      </div>
    </div>
    {status && <p role="status" className="text-xs text-text-secondary">{status}</p>}
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
  </section>
}
