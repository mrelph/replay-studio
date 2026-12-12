import { useRef, type PointerEvent } from 'react'
import {
  tacticsArrow, tacticsCueOpacity, tacticsHighlightVisual, tacticsLaneProgress, tacticsLaneStyle,
  tacticsPosition, tacticsRoute, tacticsZoneBounds, tacticsZoneLabelSize,
  TACTICS_COLORS, TACTICS_HIGHLIGHT_RADIUS, TACTICS_NAMES, TACTICS_ZONE_FILL,
  type TacticsLane, type TacticsPoint, type TacticsScene, type TacticsSide,
} from '@/utils/tactics'

interface BoardEditor {
  playerId: string
  laneKind?: TacticsLane['kind'] | 'zone'
  cueId?: string
  anchor: TacticsPoint | null
  choosePlayer: (id: string) => void
  movePlayer: (id: string, point: TacticsPoint) => void
  choosePoint: (point: TacticsPoint) => void
}

interface TacticsBoardProps {
  side: TacticsSide
  scene: TacticsScene
  time: number
  ghosts: boolean
  still: string
  width: number
  height: number
  editor?: BoardEditor
}

export default function TacticsBoard({ side, scene, time, ghosts, still, width, height, editor }: TacticsBoardProps) {
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id: string; pointer: number; offset: TacticsPoint } | null>(null)
  const color = TACTICS_COLORS[side]
  const unit = Math.min(width, height) / 180
  const place = ({ x, y }: TacticsPoint) => ({ x: x * width, y: y * height })

  function eventPoint(event: PointerEvent): TacticsPoint {
    const rect = svg.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    }
  }

  return <figure className="min-w-0 overflow-hidden rounded-lg border border-border-subtle bg-surface-sunken">
    <figcaption className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-text-primary">
      <span aria-hidden="true" className="size-2 rounded-full" style={{ background: color }} />
      {TACTICS_NAMES[side]}
      <span className="ml-auto font-normal text-text-tertiary">{scene.players.length} players</span>
    </figcaption>
    <div className="relative bg-[#091522]" style={{ aspectRatio: width / height }}>
      {still && <img alt="" src={still} className="absolute inset-0 size-full select-none object-fill" draggable={false} />}
      <svg
        ref={svg}
        aria-label={`${TACTICS_NAMES[side]} positions`}
        viewBox={`0 0 ${width} ${height}`}
        className={`relative block size-full touch-none ${editor?.laneKind ? 'cursor-crosshair' : ''}`}
        onPointerDown={event => {
          if (event.button === 0 && editor?.laneKind) editor.choosePoint(eventPoint(event))
        }}
        onPointerMove={event => {
          const gesture = drag.current
          if (!gesture || gesture.pointer !== event.pointerId) return
          const point = eventPoint(event)
          editor?.movePlayer(gesture.id, { x: point.x + gesture.offset.x, y: point.y + gesture.offset.y })
        }}
        onLostPointerCapture={() => { drag.current = null }}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
      >
        {!still && <path d={`M ${width / 2} 0 V ${height} M 0 ${height / 2} H ${width}`} stroke="#29394b" strokeWidth={unit * 0.5} />}
        {scene.players.filter(player => player.keys.length > 1).map(player => {
          const start = place(player.keys[0])
          return <g key={player.id} opacity={editor?.playerId === player.id ? 0.9 : 0.65} pointerEvents="none">
            <path d={tacticsRoute(player, place)} fill="none" stroke={color} strokeWidth={unit * 0.75}
              strokeDasharray={`${unit * 1.2} ${unit * 1.5}`} strokeLinecap="round" strokeLinejoin="round" />
            {ghosts && <circle cx={start.x} cy={start.y} r={unit * 4.5}
              fill="none" stroke={color} strokeWidth={unit * 0.8} strokeDasharray={`${unit * 1.5} ${unit * 1.5}`} />}
          </g>
        })}
        {scene.zones?.map(zone => {
          const bounds = tacticsZoneBounds(zone, place)
          const opacity = tacticsCueOpacity(zone.timing, time)
          const fontSize = tacticsZoneLabelSize(zone.label, bounds.width, bounds.height, unit)
          return <g key={zone.id} pointerEvents="none">
            {editor?.cueId === zone.id && <rect {...bounds} stroke="white" strokeWidth={unit * 0.45} fill="none" />}
            <g opacity={opacity}>
              <rect {...bounds} fill={color} fillOpacity={TACTICS_ZONE_FILL} stroke={color}
                strokeWidth={unit * 0.8} strokeDasharray={`${unit * 2} ${unit * 1.3}`} />
              {zone.label && <text x={bounds.x + bounds.width / 2} y={bounds.y + fontSize * 0.75}
                dominantBaseline="central" textAnchor="middle" fontWeight="bold" fontFamily="sans-serif"
                fontSize={fontSize} fill={color} stroke="#0b1724" strokeWidth={fontSize * 0.025}>{zone.label}</text>}
            </g>
          </g>
        })}
        {scene.lanes.map(lane => {
          const progress = tacticsLaneProgress(lane, time)
          const { path, head } = tacticsArrow(lane, place, unit * 2, progress)
          const style = tacticsLaneStyle(lane.kind, unit)
          return <g key={lane.id} pointerEvents="none">
            {editor?.cueId === lane.id && <path d={tacticsArrow(lane, place, unit * 2).path} fill="none" stroke="white"
              opacity={0.55} strokeWidth={unit * 0.5} strokeDasharray={`${unit * 1.2} ${unit * 1.5}`} />}
            {progress > 0 && <>
              <path d={path} fill="none" stroke={color} strokeWidth={style.width} strokeLinecap="round"
                strokeDasharray={style.dash.length ? style.dash.join(' ') : undefined} />
              <path d={head} fill={color} />
            </>}
          </g>
        })}
        {editor?.anchor && <circle cx={editor.anchor.x * width} cy={editor.anchor.y * height}
          r={unit * 3} fill={color} stroke="white" strokeWidth={unit * 0.7} />}
        {scene.players.map(player => {
          const position = tacticsPosition(player, time)
          const { x, y } = place(position)
          const selected = editor?.playerId === player.id
          const interactive = editor && !editor.laneKind
          const highlight = player.highlight && tacticsHighlightVisual(player.highlight, time)
          return <g key={player.id} transform={`translate(${x} ${y})`}
            role={interactive ? 'button' : undefined}
            tabIndex={interactive ? 0 : undefined}
            aria-label={interactive ? `Player ${player.label || 'marker'}` : undefined}
            aria-pressed={interactive ? selected : undefined}
            className={interactive ? 'cursor-grab outline-offset-2 focus:outline-white active:cursor-grabbing' : ''}
            onPointerDown={interactive ? event => {
              if (event.button !== 0) return
              const point = eventPoint(event)
              drag.current = { id: player.id, pointer: event.pointerId, offset: { x: position.x - point.x, y: position.y - point.y } }
              editor.choosePlayer(player.id)
              svg.current?.setPointerCapture(event.pointerId)
            } : undefined}
            onKeyDown={interactive ? event => {
              const step = event.shiftKey ? 0.04 : 0.008
              switch (event.key) {
                case 'Enter':
                case ' ':
                  editor.choosePlayer(player.id)
                  break
                case 'ArrowLeft':
                case 'ArrowRight':
                  editor.movePlayer(player.id, { x: position.x + (event.key === 'ArrowLeft' ? -step : step), y: position.y })
                  break
                case 'ArrowUp':
                case 'ArrowDown':
                  editor.movePlayer(player.id, { x: position.x, y: position.y + (event.key === 'ArrowUp' ? -step : step) })
                  break
                default:
                  return
              }
              editor.choosePlayer(player.id)
              event.preventDefault()
              event.stopPropagation()
            } : undefined}
          >
            {interactive && <circle r={unit * 7} fill="transparent" />}
            {selected && <circle r={unit * 5.8} fill="none" stroke="#fff" strokeWidth={unit * 0.7} />}
            {highlight && <circle r={unit * TACTICS_HIGHLIGHT_RADIUS} fill="none" stroke={color} strokeWidth={unit}
              opacity={highlight.opacity} transform={`scale(${highlight.scale})`} pointerEvents="none" />}
            <circle r={unit * 4.2} stroke="#0b1724" strokeWidth={unit * 0.8} fill={color} />
            <text
              textAnchor="middle"
              dominantBaseline="central"
              fill="#0b1724"
              fontFamily="sans-serif"
              fontSize={unit * (player.label.length > 2 ? 3.2 : 4.8)}
              fontWeight="bold"
              pointerEvents="none"
            >{player.label || '•'}</text>
          </g>
        })}
      </svg>
    </div>
  </figure>
}
