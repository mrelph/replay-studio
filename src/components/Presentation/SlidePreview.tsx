import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CirclePlus, Move, RotateCcw, Trash2 } from 'lucide-react'
import { Button, Select } from '@/components/ui'
import TacticsBoard from '@/components/Tactics/TacticsBoard'
import {
  MAX_TACTICS_LANES, MAX_TACTICS_PLAYERS, TACTICS_FORMATIONS, tacticsFormation, upsertTacticsKey,
  type TacticsLane, type TacticsPoint, type TacticsScene,
} from '@/utils/tactics'
import { BOARD_HEIGHT, BOARD_WIDTH, drawRink, loadSlideLogo, paintSlide, type CardDesign, type SlideBrand } from './cards'

export function SlidePreview({ card, brand }: { card: CardDesign; brand: SlideBrand }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let current = true
    paintSlide(canvas, card, brand)
    void Promise.all([loadSlideLogo(brand.logo), document.fonts?.ready]).then(([logo]) => {
      if (current) paintSlide(canvas, card, brand, logo)
    }).catch(() => undefined)
    return () => { current = false }
  }, [card, brand])
  return <canvas ref={ref} width={960} height={540} className="block aspect-video w-full rounded-lg border border-border bg-[#08131e]"
    aria-label={card.title + ' slide preview'} />
}

function rinkImage() {
  const image = document.createElement('canvas')
  image.width = BOARD_WIDTH
  image.height = BOARD_HEIGHT
  const ctx = image.getContext('2d')
  if (!ctx) return ''
  drawRink(ctx, BOARD_WIDTH, BOARD_HEIGHT)
  return image.toDataURL('image/png')
}

export function DiagramEditor({ scene, update }: { scene: TacticsScene; update: (scene: TacticsScene) => void }) {
  const [still] = useState(rinkImage)
  const [selectedId, select] = useState('')
  const [kind, setKind] = useState<TacticsLane['kind']>()
  const [anchor, setAnchor] = useState<TacticsPoint | null>(null)
  const selected = scene.players.find(player => player.id === selectedId)
  const chooseTool = (next?: TacticsLane['kind']) => { setKind(next); setAnchor(null) }

  function choosePoint(point: TacticsPoint) {
    if (!kind || scene.lanes.length >= MAX_TACTICS_LANES) return
    if (!anchor) {
      setAnchor(point)
      return
    }
    if (Math.hypot(point.x - anchor.x, point.y - anchor.y) < 0.01) return
    update({ ...scene, lanes: [...scene.lanes, { id: crypto.randomUUID(), kind, from: anchor, to: point }] })
    setAnchor(null)
  }
  return <section aria-label="Diagram editor" className="space-y-2.5">
    <div className="flex flex-wrap items-center gap-1">
      <Button size="sm" variant={!kind ? 'primary' : 'secondary'} onClick={() => chooseTool()}><Move size={13}/> Move</Button>
      <Button size="sm" variant={kind === 'arrow' ? 'primary' : 'secondary'} disabled={scene.lanes.length >= MAX_TACTICS_LANES}
        onClick={() => chooseTool('arrow')}><ArrowUpRight size={13}/> Route</Button>
      <Button size="sm" variant={kind === 'pass' ? 'primary' : 'secondary'} disabled={scene.lanes.length >= MAX_TACTICS_LANES}
        onClick={() => chooseTool('pass')}>Pass</Button>
      <Button size="sm" variant="secondary" disabled={scene.players.length >= MAX_TACTICS_PLAYERS} onClick={() => {
        const id = crypto.randomUUID()
        update({ ...scene, players: [...scene.players, { id, label: String(scene.players.length + 1), keys: [{ time: 0, x: 0.5, y: 0.5 }] }] })
        select(id)
        chooseTool()
      }}><CirclePlus size={13}/> Marker</Button>
      <Select className="ml-auto !py-1 !text-xs" value="" aria-label="Load rink formation" onChange={event => {
        const name = TACTICS_FORMATIONS.find(formation => formation === event.target.value)
        if (name) { update(tacticsFormation(name)); select(''); chooseTool() }
      }}>
        <option value="" disabled>Formation…</option>
        {TACTICS_FORMATIONS.map(formation => <option key={formation}>{formation}</option>)}
      </Select>
    </div>
    <div className="[&_figcaption]:hidden">
      <TacticsBoard side="recommended" scene={scene} time={0} ghosts={false} still={still} width={BOARD_WIDTH} height={BOARD_HEIGHT}
        editor={{
          playerId: selectedId, laneKind: kind, anchor, choosePlayer: select, choosePoint,
          movePlayer: (id, point) => update({
            ...scene, players: scene.players.map(player => player.id === id ? upsertTacticsKey(player, 0, point) : player),
          }),
        }} />
    </div>
    <p aria-live="polite" className="text-xs text-text-secondary">
      {kind ? anchor ? 'Choose the end point on the rink.' : 'Choose the start point on the rink.' : 'Drag a marker or use its arrow keys to position it.'}
    </p>
    <div className="flex flex-wrap items-center gap-2">
      {selected && <>
        <label className="flex items-center gap-2 text-xs text-text-secondary">Marker label
          <input className="w-16 rounded-md border border-border bg-surface-sunken px-2 py-1 text-text-primary"
            value={selected.label} maxLength={4} onChange={event => {
              const label = event.target.value
              update({ ...scene, players: scene.players.map(player => player.id === selected.id ? { ...player, label } : player) })
            }}/>
        </label>
        <Button size="sm" variant="ghost" onClick={() => {
          update({ ...scene, players: scene.players.filter(player => player.id !== selected.id) })
          select('')
        }}><Trash2 size={13}/> Remove marker</Button>
      </>}
      {!!scene.lanes.length && <Button size="sm" variant="ghost" className="ml-auto"
        onClick={() => update({ ...scene, lanes: scene.lanes.slice(0, -1) })}><RotateCcw size={13}/> Undo last route</Button>}
    </div>
  </section>
}
