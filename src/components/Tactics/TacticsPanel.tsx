import { useEffect, useState } from 'react'
import { ArrowUpRight, Columns2, Diamond, Move, Pause, Play, Plus, RotateCcw, Save, SquareDashed, Trash2 } from 'lucide-react'
import { Button, Modal, Select, toast } from '@/components/ui'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { isLogo } from '@/stores/graphicsStore'
import { useVideoStore } from '@/stores/videoStore'
import { formatTimecode, frameIndexAt, timeForFrame } from '@/utils/frames'
import { videoSourceDimensions } from '@/utils/videoSourceDimensions'
import { addTacticsGraphic, type TacticsFrame } from '@/utils/tacticsCommands'
import { readTacticsGraphic } from '@/utils/tacticsFabric'
import {
  MAX_TACTICS_KEYS, MAX_TACTICS_LANES, MAX_TACTICS_PLAYERS, MAX_TACTICS_TEMPLATES, MAX_TACTICS_ZONES, MIN_TACTICS_WINDOW,
  newTacticsPlay, newTacticsWindow, readTacticsTemplates, saveTacticsTemplates, tacticsFormation, tacticsPosition, tacticsTime,
  TACTICS_FORMATIONS, TACTICS_NAMES, TACTICS_SIDES, upsertTacticsKey,
  type TacticsHighlight, type TacticsLane, type TacticsOutput, type TacticsPlay, type TacticsPlayer, type TacticsPoint,
  type TacticsScene, type TacticsSide, type TacticsTemplate, type TacticsWindow,
} from '@/utils/tactics'
import { TACTICS_STARTERS } from '@/utils/tacticsStarters'
import TacticsBoard from './TacticsBoard'

const INPUT = 'min-w-0 rounded-md border border-border bg-surface-sunken px-2.5 py-1.5 text-xs text-text-primary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'
const SELECT = '!text-xs !px-2 !py-1.5'
const LANE_NAMES = { arrow: 'Curved arrow', pass: 'Passing lane', pressure: 'Pressure arrow' }
type Placement = TacticsLane['kind'] | 'zone'

function TimingFields({ timing, duration, startLabel, endLabel, update }: {
  timing: TacticsWindow; duration: number; startLabel: string; endLabel: string; update: (timing: TacticsWindow) => void
}) {
  function slider(label: string, edge: 'start' | 'end', min: number, max: number) {
    const value = `${(timing[edge] * duration).toFixed(2)}s`
    return <label className="grid min-w-28 grow gap-1 text-text-secondary">
      <span className="flex justify-between gap-4">{label}<span className="font-mono tabular-nums">{value}</span></span>
      <input type="range" className="w-full accent-accent" aria-label={label} aria-valuetext={value}
        min={tacticsTime(min) * 1000} max={tacticsTime(max) * 1000} step={1} value={timing[edge] * 1000}
        onChange={event => update({ ...timing, [edge]: tacticsTime(event.currentTarget.valueAsNumber / 1000) })} />
    </label>
  }
  return <div className="flex min-w-52 grow flex-wrap gap-x-5 gap-y-2">
    {slider(startLabel, 'start', 0, timing.end - MIN_TACTICS_WINDOW)}
    {slider(endLabel, 'end', timing.start + MIN_TACTICS_WINDOW, 1)}
  </div>
}

export default function TacticsPanel({ selected }: { selected?: Annotation }) {
  const canvas = useDrawingStore(s => s.canvas)
  const video = useVideoStore(s => s.videoElement)
  const [session, setSession] = useState<{ frame: TacticsFrame; editing?: Annotation }>()
  const saved = selected?.toolType === 'tactical-play' ? readTacticsGraphic(selected.object) : undefined

  function open(editing?: Annotation) {
    if (!video || !canvas || video.readyState < 2) {
      toast('info', 'Wait for the video to finish loading.')
      return
    }
    const store = useVideoStore.getState()
    const { width, height } = videoSourceDimensions(video)
    if (!width || !height) return
    const time = editing ? editing.startTime : store.captureDrawFrame()
    if (editing) {
      store.pause()
      store.seek(timeForFrame(frameIndexAt(time, store.fps), store.fps))
    }
    setSession({ frame: { time, width, height, video, source: video.dataset.source ?? video.currentSrc }, editing })
  }

  return <div className="grid gap-3">
    <p className="leading-relaxed text-text-secondary">Animate routes, highlight players, and mark coverage on a paused frame. Build a sequence or start from a saved play.</p>
    {saved && <Button onClick={() => open(selected)} disabled={!canvas || !video}>
      <Move size={14} /> Edit selected play
    </Button>}
    <Button onClick={() => open()} variant={saved ? 'secondary' : 'primary'} disabled={!canvas || !video}>
      <Plus size={14} /> New tactical play
    </Button>
    {session && <TacticsEditor frame={session.frame} editing={session.editing} close={() => setSession(undefined)} />}
  </div>
}

function TacticsEditor({ frame, editing, close }: { frame: TacticsFrame; editing?: Annotation; close: () => void }) {
  const graphic = editing ? readTacticsGraphic(editing.object) : undefined
  const [draft, setDraft] = useState<TacticsPlay>(() => graphic?.play ?? newTacticsPlay())
  const [chosenOutput, setChosenOutput] = useState<TacticsOutput>()
  const [side, setSide] = useState<TacticsSide>(() => graphic?.output === 'recommended' ? 'recommended' : 'actual')
  const [compare, setCompare] = useState(() => graphic?.output === 'comparison')
  const output = chosenOutput ?? (compare ? 'comparison' : side)
  const [playerId, setPlayerId] = useState('')
  const [placement, setPlacement] = useState<Placement>()
  const [anchor, setAnchor] = useState<TacticsPoint | null>(null)
  const [cueId, setCueId] = useState('')
  const [time, setTime] = useState(0)
  const [running, setRunning] = useState(false)
  const [still, setStill] = useState<HTMLImageElement>()
  const [templates, setTemplates] = useState(readTacticsTemplates)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const scene = draft[side]
  const player = scene.players.find(current => current.id === playerId)
  const cue = [...scene.lanes, ...(scene.zones ?? [])].find(current => current.id === cueId)
  const keyHere = player?.keys.some(key => key.time === time)
  const fps = useVideoStore(s => s.fps)
  const hasOutput = (output === 'comparison' ? TACTICS_SIDES : [output]).some(current => {
    const { players, lanes, zones } = draft[current]
    return players.length + lanes.length + (zones?.length ?? 0) > 0
  })

  useEffect(() => {
    let active = true
    async function capture() {
      if (frame.video.seeking || frame.video.readyState < 2 || frameIndexAt(frame.video.currentTime, fps) !== frameIndexAt(frame.time, fps)) return
      try {
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Video frame capture is unavailable.')
        let src = ''
        // Use the same bounded PNG format as the project's embedded images.
        for (const limit of [960, 720, 540, 400, 280]) {
          const scale = Math.min(1, limit / Math.max(frame.width, frame.height))
          canvas.width = Math.max(1, Math.round(frame.width * scale))
          canvas.height = Math.max(1, Math.round(frame.height * scale))
          context.drawImage(frame.video, 0, 0, canvas.width, canvas.height)
          const candidate = canvas.toDataURL('image/png')
          if (isLogo(candidate)) {
            src = candidate
            break
          }
        }
        if (!src) throw new Error('Video frame capture did not fit in the project.')
        const image = new Image()
        image.src = src
        await image.decode()
        if (active) setStill(image)
      } catch {
        if (active) setError('Could not capture the paused video frame.')
      }
    }
    const video = frame.video
    video.addEventListener('seeked', capture)
    video.addEventListener('loadeddata', capture)
    void capture()
    return () => {
      active = false
      video.removeEventListener('seeked', capture)
      video.removeEventListener('loadeddata', capture)
    }
  }, [frame, fps])

  useEffect(() => {
    if (!running) return
    let request = 0
    let start: number | undefined
    const offset = time
    function tick(now: number) {
      start ??= now
      const progress = Math.min(1, offset + (now - start) / (draft.duration * 1000))
      setTime(progress)
      if (progress < 1) request = requestAnimationFrame(tick)
      else setRunning(false)
    }
    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
    // Playback starts at the current scrubber position, which the loop then owns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, draft.duration])

  function updateScene(change: (previous: TacticsScene) => TacticsScene) {
    setDraft(previous => ({ ...previous, [side]: change(previous[side]) }))
  }

  function updatePlayer(id: string, change: (previous: TacticsPlayer) => TacticsPlayer) {
    updateScene(current => ({ ...current, players: current.players.map(p => p.id === id ? change(p) : p) }))
  }

  function seek(to: number) {
    setRunning(false)
    setTime(tacticsTime(to))
  }

  function selectSide(next: TacticsSide) {
    setSide(next)
    clearSelection()
  }

  function clearSelection() {
    setPlayerId('')
    setAnchor(null)
    setPlacement(undefined)
    setCueId('')
  }

  function placeCue(point: TacticsPoint) {
    if (!placement) return
    if (!anchor) {
      setAnchor(point)
      return
    }
    const dx = Math.abs(anchor.x - point.x)
    const dy = Math.abs(anchor.y - point.y)
    const id = crypto.randomUUID()
    const geometry = { id, from: anchor, to: point }
    if (placement === 'zone') {
      if (Math.min(dx, dy) < 0.02 || (scene.zones?.length ?? 0) >= MAX_TACTICS_ZONES) return
      const zone = { ...geometry, timing: newTacticsWindow(time, 0.6), label: '' }
      updateScene(current => ({ ...current, zones: [...(current.zones ?? []), zone] }))
    } else {
      if (Math.hypot(dx, dy) < 0.01 || scene.lanes.length >= MAX_TACTICS_LANES) return
      const lane = { ...geometry, kind: placement, timing: newTacticsWindow(time, 0.25) }
      updateScene(current => ({ ...current, lanes: [...current.lanes, lane] }))
    }
    setCueId(id)
    setAnchor(null)
    setPlacement(undefined)
  }

  function persist(next: TacticsTemplate[]) {
    try {
      saveTacticsTemplates(next)
      setTemplates(next)
      setError('')
      return true
    } catch {
      setError('Could not save templates on this computer.')
      return false
    }
  }

  function saveTemplate() {
    const name = draft.name.trim()
    if (!name) return
    const others = templates.filter(template => template.play.name !== name)
    if (others.length >= MAX_TACTICS_TEMPLATES) {
      setError(`Delete a template before saving more than ${MAX_TACTICS_TEMPLATES}.`)
      return
    }
    if (persist([{ play: { ...draft, name }, output }, ...others])) toast('success', 'Tactical sequence saved on this computer')
  }

  function loadTemplate(template: TacticsTemplate) {
    setDraft(template.play)
    setChosenOutput(template.output)
    if (template.output) {
      setSide(template.output === 'recommended' ? 'recommended' : 'actual')
      setCompare(template.output === 'comparison')
    }
    clearSelection()
    seek(0)
  }

  function apply() {
    setSaving(true)
    try {
      if (!addTacticsGraphic(draft, output, frame, still, editing)) {
        setError('The video or selected play changed. Reopen Tactics to try again.')
        return
      }
      close()
      toast('success', editing ? 'Tactical play updated' : 'Tactical play added to the freeze frame')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The play could not be added to the timeline.')
    } finally {
      setSaving(false)
    }
  }

  return <Modal open onClose={close} title={editing ? 'Edit tactical play' : 'Tactical play'} maxWidth="max-w-6xl" footer={
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="space-y-1">
        <label className="block text-xs text-text-secondary" htmlFor="tactics-output">Add to timeline</label>
        <Select id="tactics-output" className={SELECT} value={output} onChange={event => setChosenOutput(event.target.value as TacticsOutput)}>
          <option value="actual">Actual overlay</option>
          <option value="recommended">Recommended overlay</option>
          <option value="comparison">Side-by-side comparison</option>
        </Select>
      </div>
      <div className="flex grow items-center justify-end gap-2">
        <span className="text-xs tabular-nums text-text-tertiary">{formatTimecode(frame.time, fps)}</span>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button onClick={apply} disabled={saving || !hasOutput || (output === 'comparison' && !still)}>
          {editing ? 'Update play' : 'Add play'}
        </Button>
      </div>
    </div>
  }>
    <div className="grid gap-4 p-4 text-xs sm:p-6">
      {error && <p role="alert" className="rounded-md border border-error px-3 py-2 text-text-primary">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-surface-sunken p-1">
          {TACTICS_SIDES.map(current => <Button key={current} size="sm" variant={side === current && !compare ? 'secondary' : 'ghost'}
            aria-pressed={side === current && !compare} onClick={() => { selectSide(current); setCompare(false) }}>
            {TACTICS_NAMES[current]}
          </Button>)}
          <Button size="sm" aria-pressed={compare} variant={compare ? 'secondary' : 'ghost'} onClick={() => setCompare(!compare)}>
            <Columns2 size={14} /> Compare
          </Button>
        </div>
        <label className="flex items-center gap-2 text-text-secondary">
          <input type="checkbox" checked={draft.ghosts} onChange={event => setDraft(previous => ({ ...previous, ghosts: event.target.checked }))} />
          Ghost starting positions
        </label>
      </div>
      <div className={`mx-auto w-full ${compare ? 'grid grid-cols-2 gap-3' : ''}`}
        style={{ maxWidth: compare
          ? `min(100%, calc(${76 * frame.width / frame.height}vh + 0.75rem))`
          : `min(48rem, ${38 * frame.width / frame.height}vh)` }}>
        {(compare ? TACTICS_SIDES : [side]).map(current => <TacticsBoard key={current}
          side={current} scene={draft[current]} time={time} ghosts={draft.ghosts}
          still={still?.src ?? ''} width={frame.width} height={frame.height}
          editor={compare || running ? undefined : {
            playerId, laneKind: placement, anchor, cueId, choosePlayer: setPlayerId, choosePoint: placeCue,
            movePlayer: (id, point) => updatePlayer(id, previous => upsertTacticsKey(previous, time, point)),
          }}
        />)}
      </div>
      <div className="rounded-lg border border-border-subtle bg-surface-sunken px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" className="h-8" aria-label={running ? 'Pause preview' : 'Play preview'}
            onClick={() => {
              if (running) seek(time)
              else {
                if (time >= 1) setTime(0)
                setRunning(true)
              }
            }}>
            {running ? <Pause size={15} /> : <Play size={15} />}
          </Button>
          <Button size="sm" variant="ghost" aria-label="Return to start" onClick={() => seek(0)}><RotateCcw size={14} /></Button>
          <input type="range" className="min-w-0 flex-1 accent-accent" aria-label="Tactical playback position"
            min={0} max={1000} value={Math.round(time * 1000)} onChange={event => seek(event.currentTarget.valueAsNumber / 1000)} />
          <span className="min-w-[6.5ch] text-right font-mono tabular-nums text-text-secondary">{(time * draft.duration).toFixed(2)}s</span>
          <Select aria-label="Play duration" className={SELECT} value={draft.duration} onChange={event => {
            setRunning(false)
            setDraft(previous => ({ ...previous, duration: Number(event.target.value) }))
          }}>
            {[1, 2, 3, 4, 5, 6, 7, 8].map(seconds => <option key={seconds} value={seconds}>{seconds}s</option>)}
          </Select>
        </div>
        {!compare && <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-text-secondary">{player ? `Player ${player.label || 'marker'} keyframes` : 'Select a player to edit keyframes'}</span>
          {player?.keys.map(key => <Button key={key.time} size="sm" variant={key.time === time ? 'primary' : 'secondary'}
            onClick={() => seek(key.time)} aria-pressed={key.time === time}><Diamond size={10} />{(key.time * draft.duration).toFixed(2)}s</Button>)}
          {player && <Button size="sm" variant="ghost" disabled={Boolean(keyHere) || player.keys.length >= MAX_TACTICS_KEYS || running}
            onClick={() => updatePlayer(player.id, previous => upsertTacticsKey(previous, time, tacticsPosition(previous, time)))}>
            <Plus size={12} /> Keyframe
          </Button>}
          {player && <Button size="sm" variant="ghost" disabled={time === 0 || !keyHere || running}
            aria-label="Delete current keyframe" onClick={() => updatePlayer(player.id, previous => ({ ...previous, keys: previous.keys.filter(key => key.time !== time) }))}>
            <Trash2 size={13} />
          </Button>}
        </div>}
      </div>
      {!compare && <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Select className={SELECT} value="" aria-label="Formation preset" onChange={event => {
            const formation = event.target.value as typeof TACTICS_FORMATIONS[number]
            clearSelection()
            seek(0)
            updateScene(() => tacticsFormation(formation))
          }}>
            <option value="" disabled>Formation preset…</option>
            {TACTICS_FORMATIONS.map(formation => <option key={formation}>{formation}</option>)}
          </Select>
          {side === 'recommended' && <Button variant="secondary" size="sm" onClick={() => {
            clearSelection()
            seek(0)
            setDraft(previous => ({ ...previous, recommended: previous.actual }))
          }}>Copy actual play</Button>}
          <Button size="sm" variant="secondary" disabled={scene.players.length >= MAX_TACTICS_PLAYERS || running} onClick={() => {
            const id = crypto.randomUUID()
            updateScene(current => {
              const labels = new Set(current.players.map(marker => marker.label))
              const label = Array.from({ length: MAX_TACTICS_PLAYERS }, (_, i) => String(i + 1)).find(number => !labels.has(number)) ?? ''
              const player = { id, label, keys: [{ x: 0.5, y: 0.6, time: 0 }] }
              return { ...current, players: [...current.players, player] }
            })
            setPlayerId(id)
          }}><Plus size={13} /> Player</Button>
          <Select className={SELECT} aria-label="Select player" value={playerId} onChange={event => setPlayerId(event.target.value)}>
            <option value="">Select player…</option>
            {scene.players.map((current, index) => <option key={current.id} value={current.id}>{current.label || `Marker ${index + 1}`}</option>)}
          </Select>
          {player && <>
            <input aria-label="Player label" className={`${INPUT} w-16`} maxLength={4} value={player.label} disabled={running}
              onChange={event => updatePlayer(player.id, previous => ({ ...previous, label: event.target.value }))} />
            <Select className={SELECT} aria-label="Player highlight" value={player.highlight?.style ?? ''} disabled={running}
              onChange={event => {
                const style = event.target.value as TacticsHighlight['style'] | ''
                updatePlayer(player.id, previous => ({
                  ...previous, highlight: style ? { ...(previous.highlight ?? newTacticsWindow(time, 0.6)), style } : undefined,
                }))
              }}>
              <option value="">No highlight</option>
              <option value="ring">Highlight ring</option>
              <option value="pulse">Pulsing highlight</option>
            </Select>
            <Button size="sm" variant="ghost" aria-label="Remove selected player" disabled={running} onClick={() => {
              updateScene(current => ({ ...current, players: current.players.filter(p => p.id !== player.id) }))
              setPlayerId('')
            }}><Trash2 size={14} /></Button>
          </>}
        </div>
        {player?.highlight && !running && <div className="flex flex-wrap items-center gap-3 rounded-md bg-surface-sunken px-3 py-2">
          <span className="font-semibold">Player {player.label || 'marker'} highlight</span>
          <TimingFields timing={player.highlight} duration={draft.duration} startLabel="Highlight starts" endLabel="Highlight ends"
            update={timing => updatePlayer(player.id, previous => ({ ...previous, highlight: { ...timing, style: player.highlight!.style } }))} />
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          {([...Object.keys(LANE_NAMES), 'zone'] as Placement[]).map(kind => <Button key={kind} size="sm"
            variant={placement === kind ? 'primary' : 'secondary'} aria-pressed={placement === kind}
            disabled={running || (kind === 'zone' ? (scene.zones?.length ?? 0) >= MAX_TACTICS_ZONES : scene.lanes.length >= MAX_TACTICS_LANES)}
            onClick={() => { setAnchor(null); setCueId(''); setPlacement(placement === kind ? undefined : kind) }}>
            {kind === 'zone' ? <><SquareDashed size={13} /> Coverage zone</> : <><ArrowUpRight size={13} /> {LANE_NAMES[kind]}</>}
          </Button>)}
          {scene.lanes.length + (scene.zones?.length ?? 0) > 0 && <Select className={SELECT} value={cueId}
            aria-label="Edit tactical graphic" disabled={running} onChange={event => {
              setCueId(event.target.value)
              setPlacement(undefined)
              setAnchor(null)
            }}>
            <option value="">Edit graphic…</option>
            {scene.lanes.map((lane, index) => <option key={lane.id} value={lane.id}>{LANE_NAMES[lane.kind]} {index + 1}</option>)}
            {scene.zones?.map((zone, index) => <option key={zone.id} value={zone.id}>{zone.label || `Coverage zone ${index + 1}`}</option>)}
          </Select>}
          {placement && <span aria-live="polite" className="text-text-tertiary">{placement === 'zone'
            ? (anchor ? 'Click the opposite corner.' : 'Click the first corner.')
            : (anchor ? 'Click the end point.' : 'Click the starting point.')}</span>}
        </div>
        {cue && !running && <div className="flex flex-wrap items-center gap-3 rounded-md bg-surface-sunken px-3 py-2">
          {'label' in cue && <input aria-label="Zone label" placeholder="Zone label" className={`${INPUT} w-32`}
            maxLength={18} value={cue.label} onChange={event => {
              const label = event.target.value
              updateScene(current => ({ ...current, zones: current.zones?.map(zone => zone.id === cue.id ? { ...zone, label } : zone) }))
            }} />}
          {!('label' in cue) && <label className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(cue.timing)} onChange={event => {
              const timing = event.target.checked ? newTacticsWindow(time, 0.25) : undefined
              updateScene(current => ({ ...current, lanes: current.lanes.map(lane => lane.id === cue.id ? { ...lane, timing } : lane) }))
            }} /> Draw on
          </label>}
          {cue.timing && <TimingFields timing={cue.timing} duration={draft.duration}
            startLabel={'label' in cue ? 'Zone starts' : 'Arrow starts'} endLabel={'label' in cue ? 'Zone ends' : 'Arrow finishes'}
            update={timing => updateScene(current => ({
              ...current,
              ...('label' in cue
                ? { zones: current.zones?.map(zone => zone.id === cue.id ? { ...zone, timing } : zone) }
                : { lanes: current.lanes.map(lane => lane.id === cue.id ? { ...lane, timing } : lane) }),
            }))} />}
          <Button size="sm" variant="ghost" className="ml-auto" aria-label="Remove tactical graphic" onClick={() => {
            updateScene(current => ({ ...current, lanes: current.lanes.filter(lane => lane.id !== cue.id),
              zones: current.zones?.filter(zone => zone.id !== cue.id) }))
            setCueId('')
          }}><Trash2 size={14} /></Button>
        </div>}
      </div>}
      <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
        <input aria-label="Play name" placeholder="Name this play" className={`${INPUT} grow`} maxLength={48}
          value={draft.name} onChange={event => setDraft(previous => ({ ...previous, name: event.target.value }))} />
        <Button size="sm" variant="secondary" disabled={!draft.name.trim() || !hasOutput}
          onClick={saveTemplate}><Save size={13} /> Save sequence</Button>
        <Select className={SELECT} value="" aria-label="Load tactical sequence" onChange={event => {
          const template = [...TACTICS_STARTERS, ...templates][Number(event.target.value)]
          if (template) loadTemplate(template)
        }}>
          <option value="" disabled>Load sequence…</option>
          <optgroup label="Starters">
            {TACTICS_STARTERS.map((template, index) => <option key={template.play.name} value={index}>{template.play.name}</option>)}
          </optgroup>
          {templates.length > 0 && <optgroup label="Saved on this computer">
            {templates.map((template, index) => <option key={template.play.name} value={TACTICS_STARTERS.length + index}>{template.play.name}</option>)}
          </optgroup>}
        </Select>
        {templates.some(template => template.play.name === draft.name.trim()) && (
          <Button size="sm" variant="ghost" aria-label="Delete saved sequence" onClick={() => persist(templates.filter(template => template.play.name !== draft.name.trim()))}><Trash2 size={14} /></Button>
        )}
      </div>
    </div>
  </Modal>
}
