import AnnotationDetails from '@/components/Timeline/AnnotationDetails'
import { useDrawingStore } from '@/stores/drawingStore'
import { annotationLabel } from '@/components/Timeline/annotationLabel'
import { readGraphicTitle } from '@/utils/titleGraphics'
import { useEffect, useRef, useState } from 'react'
import { Check, Palette, Upload, X } from 'lucide-react'
import { Button, IconButton, Select, toast } from '@/components/ui'
import { looks, readKit, useGraphicsStore, type GraphicsKit, type GraphicsStyle } from '@/stores/graphicsStore'
import { applyGraphics } from '@/utils/projectGraphics'
import { importLogo } from '@/utils/graphicAssets'
import Titles from './Titles'
import Motion from './Motion'
import TacticsPanel from '@/components/Tactics/TacticsPanel'

const savedKey = 'replay-studio-saved-kits'
function readTeams(): GraphicsKit[] {
  try {
    const list = JSON.parse(localStorage.getItem(savedKey) || '[]')
    return Array.isArray(list) ? list.map(readKit).filter((k): k is GraphicsKit => !!k).slice(0, 12) : []
  } catch { return [] }
}

function Look({ kit, change }: { kit: GraphicsKit; change: (kit: GraphicsKit) => void }) {
  const [scope, setScope] = useState<Parameters<typeof applyGraphics>[1]>('style')
  const [teams, setTeams] = useState(readTeams)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const save = (list: GraphicsKit[]) => {
    try {
      localStorage.setItem(savedKey, JSON.stringify(list))
      setTeams(list)
      return true
    } catch { toast('error', 'Storage is full. Remove a team kit and try again.'); return false }
  }
  const name = kit.team.trim()
  const existing = teams.find(t => t.team === name)
  const rest = teams.filter(t => t.team !== name)
  const apply = () => {
    if (applyGraphics({ ...kit, team: name }, scope)) {
      toast('success', scope === 'new' ? 'New graphics will use this look' : 'Project graphics updated. Undo to restore the previous look.')
    } else toast('info', 'Wait for the video to finish loading.')
  }
  return <div className="space-y-4">
    <fieldset className="space-y-1.5">
      <legend className="font-semibold text-text-primary mb-1">Project style</legend>
      {(Object.keys(looks) as GraphicsStyle[]).map(style => {
        const active = kit.style === style
        const look = looks[style]
        return <button key={style} aria-pressed={active} onClick={() => change({ ...kit, style })}
          className={'w-full flex gap-2 items-center text-left border p-1.5 rounded-lg ' +
            (active ? 'border-accent bg-accent/10' : 'border-border-subtle hover:border-border-strong')}>
          <svg aria-hidden="true" width="64" height="40" viewBox="0 0 64 40" className="rounded shrink-0">
            <rect width="64" height="40" fill="#152536" />
            <path d="M0 9H64M12 0V40" stroke="#30475e" />
            <circle cx="12" cy="9" r="6" fill="none" stroke="#30475e" />
            <ellipse cx="18" cy="28" rx="12" ry="5" fill={kit.primary} fillOpacity={look.fill} stroke={kit.primary}
              strokeWidth={look.width / 3} style={style === 'broadcast' ? { filter: 'drop-shadow(0 0 3px '+kit.primary+')' } : {}} />
            <path d="M29 22Q38 9 55 12M49 6L56 12L48 17" fill="none" stroke={kit.accent} strokeWidth={look.width / 3} strokeLinecap="round" />
          </svg>
          <span className="flex-1"><strong className="text-text-primary">{look.name}</strong>
            <span className="block mt-0.5 text-[11px] text-text-secondary">{look.description}</span></span>
          {active && <Check className="text-accent" size={15} />}
        </button>
      })}
    </fieldset>
    <section className="space-y-2 border-t border-border-subtle pt-3">
      <h3 className="font-semibold text-text-primary">Team kit</h3>
      {!!teams.length && <Select fullWidth aria-label="Saved team kits" value="" onChange={e => {
        const team = teams.find(t => t.team === e.target.value)
        if (team) change(team)
      }}>
        <option value="" disabled>Load a saved kit…</option>
        {teams.map(t => <option key={t.team}>{t.team}</option>)}
      </Select>}
      <input aria-label="Team name" placeholder="Team name" maxLength={48} value={kit.team} onChange={e => change({ ...kit, team: e.target.value })}
        className="w-full rounded-md bg-surface-sunken text-text-primary border border-border px-2 py-2" />
      <div className="grid grid-cols-2 gap-2">
        {(['primary', 'accent'] as const).map(key => <label key={key} className="flex items-center gap-2">
          <input type="color" value={kit[key]} onChange={e => change({ ...kit, [key]: e.target.value })}
            className="w-9 h-9 rounded cursor-pointer bg-surface-sunken" />
          <span className="capitalize">{key}<span className="block font-mono text-[11px] uppercase text-text-tertiary">{kit[key]}</span></span>
        </label>)}
      </div>
      <div className="flex gap-2 items-center">
        {kit.logo && <img alt="Team logo" className="h-10 w-10 object-contain" src={kit.logo} />}
        <input type="file" hidden ref={input} aria-label="Choose team logo" accept="image/png,image/jpeg,image/webp" onChange={async e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setBusy(true)
          try { change({ ...kit, logo: await importLogo(file) }) }
          catch (error) { toast('error', error instanceof Error ? error.message : 'Unable to load logo') }
          finally { setBusy(false) }
        }} />
        <Button size="sm" disabled={busy} variant="secondary" onClick={() => input.current?.click()}><Upload size={14} />{kit.logo ? 'Change logo' : 'Add logo'}</Button>
        {kit.logo && <IconButton size="sm" aria-label="Remove team logo" onClick={() => change({ ...kit, logo: '' })}><X size={14} /></IconButton>}
      </div>
      <div className="flex gap-1">
        <Button size="sm" variant="secondary" disabled={!name || busy} onClick={() => {
          if (rest.length >= 12) return toast('info', 'Remove a saved kit first. You can keep up to 12.')
          if (save([{ ...kit, team: name }, ...rest])) toast('success', 'Team kit saved on this computer')
        }}>{existing ? 'Update saved kit' : 'Save kit'}</Button>
        {existing && <Button size="sm" variant="ghost" onClick={() => save(rest)}>Forget kit</Button>}
      </div>
    </section>
    <div className="sticky bottom-0 bg-surface-elevated border-t border-border-subtle py-3 space-y-2">
      <Select fullWidth aria-label="Apply graphics to" value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
        <option value="style">Project · keep drawing colors</option>
        <option value="team">Project · use team colors</option>
        <option value="new">New graphics only</option>
      </Select>
      <Button className="w-full" onClick={apply} disabled={busy}>Apply look</Button>
    </div>
  </div>
}

export type GraphicsTab = 'Look' | 'Titles' | 'Motion' | 'Tactics' | 'Edit'
export default function GraphicsPanel({ close, tab, setTab }: {
  close: () => void
  tab: GraphicsTab
  setTab: (tab: GraphicsTab) => void
}) {
  const kit = useGraphicsStore(s => s.kit)
  const [draft, change] = useState(kit)
  const selected = useDrawingStore(s => s.annotations.find(a => a.id === s.selectedAnnotationId))
  const { updateAnnotation, removeAnnotation } = useDrawingStore.getState()
  useEffect(() => {
    if (!selected && tab === 'Edit') setTab('Look')
  }, [selected, tab, setTab])
  useEffect(() => change(kit), [kit])
  return <section className="w-full flex flex-col min-h-0 flex-1 bg-surface-elevated border-l border-border-subtle text-xs text-text-secondary">
    <div className="p-3 pb-2 space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><Palette size={16} /> Graphics</h2>
        <IconButton size="sm" onClick={close} aria-label="Close graphics"><X size={16}/></IconButton>
      </div>
      <div className={'grid bg-surface-sunken p-1 rounded-lg ' + (selected ? 'grid-cols-5' : 'grid-cols-4')}>
        {(['Look','Titles','Motion','Tactics','Edit'] as const).filter(t => t !== 'Edit' || selected).map(t => <Button key={t} size="sm" variant={tab === t ? 'primary' : 'ghost'}
          className="!px-1" aria-pressed={t === tab} onClick={() => setTab(t)}>{t}</Button>)}
      </div>
    </div>
    <div key={tab} className="flex-1 overflow-y-auto min-h-0 px-3 pt-1 pb-3">
      {selected && tab !== 'Edit' && <button onClick={() => setTab('Edit')}
        className="mb-3 flex items-center gap-2 w-full p-2 rounded-md bg-accent-subtle text-accent">
        <span className="truncate capitalize">{annotationLabel(selected)}</span>
        <span className="ml-auto shrink-0">Edit properties →</span>
      </button>}
      {tab !== 'Look' && draft !== kit && <p className="mb-3">Apply your changes in Look to use them here.</p>}
      {tab === 'Look' ? <Look kit={draft} change={change} /> : tab === 'Titles' ? <Titles /> : tab === 'Tactics' ? <TacticsPanel selected={selected} /> : tab === 'Edit' && selected ?
        <div className="graphic-properties">
          {selected.toolType === 'tactical-play' && <Button size="sm" variant="secondary" onClick={() => setTab('Tactics')}>Edit tactical play</Button>}
          {readGraphicTitle(selected.object) && <Button size="sm" variant="secondary" onClick={() => setTab('Titles')}>Edit title or logo</Button>}
          <AnnotationDetails key={selected.id} annotation={selected}
            onUpdate={updates => updateAnnotation(selected.id, updates)} onUpdateAnnotation={updateAnnotation}
            onDelete={() => removeAnnotation(selected.id)} />
        </div> : <Motion />}
    </div>
  </section>
}
