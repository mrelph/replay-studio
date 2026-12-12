import { fabric } from '@/lib/fabric'
import { withAlpha } from './surfaceShape'
import {
  parseTacticsPlay, tacticsArrow, tacticsCueOpacity, tacticsHighlightVisual, tacticsLaneProgress, tacticsLaneStyle,
  tacticsPosition, tacticsRoute, tacticsZoneBounds, tacticsZoneLabelSize,
  TACTICS_COLORS, TACTICS_HIGHLIGHT_RADIUS, TACTICS_NAMES, TACTICS_SIDES, TACTICS_ZONE_FILL,
  type TacticsLane, type TacticsOutput, type TacticsPlay, type TacticsPlayer, type TacticsPoint, type TacticsSide, type TacticsZone,
} from './tactics'

type Dimensions = { width: number; height: number }
type TacticsGraphic = Dimensions & { play: TacticsPlay; output: TacticsOutput }
type Token = { player: TacticsPlayer; object: fabric.Group; place: (point: TacticsPoint) => TacticsPoint }
type TacticsMotion = { graphic: TacticsGraphic; tokens: Token[]; progress: number }
type Board = ReturnType<typeof boardGeometry>

const MARKER_PREFIX = 'ReplayTactics/1 '
const MOTION = new WeakMap<fabric.Object, TacticsMotion | null>()
const backdrop = '#0b1724'

function playbackSides(output: TacticsOutput): readonly TacticsSide[] {
  return output === 'comparison' ? TACTICS_SIDES : [output]
}

function boardGeometry({ width, height, output }: TacticsGraphic, index: number) {
  const scale = output === 'comparison' ? 0.475 : 1
  const boardWidth = width * scale
  const boardHeight = height * scale
  const x = scale === 1 ? 0 : width * (0.015 + index * 0.495)
  const y = scale === 1 ? 0 : (height - boardHeight) / 2
  const place = ({ x: px, y: py }: TacticsPoint) => ({ x: x + px * boardWidth, y: y + py * boardHeight })
  return { place, x, y, boardWidth, boardHeight, unit: Math.min(boardWidth, boardHeight) / 180 }
}

function markerAnchor(graphic: TacticsGraphic): TacticsPoint {
  const { output, play } = graphic
  const scene = output === 'comparison' ? undefined : play[output]
  const reference = scene?.players[0]?.keys[0] ?? scene?.lanes[0]?.from ?? scene?.zones?.[0]?.from ?? { x: 0.5, y: 0.5 }
  return boardGeometry(graphic, 0).place(reference)
}

function laneShapes(lane: TacticsLane, { place, unit }: Board, color: string) {
  const { path, head } = tacticsArrow(lane, place, unit * 2)
  const style = tacticsLaneStyle(lane.kind, unit)
  return [new fabric.Path(path, {
    fill: 'transparent', stroke: color, strokeWidth: style.width, strokeLineCap: 'round', strokeDashArray: style.dash,
  }), new fabric.Path(head, { fill: color, strokeWidth: 0 })]
}

function zoneShape(zone: TacticsZone, { place, unit }: Board, color: string) {
  const { x, y, width, height } = tacticsZoneBounds(zone, place)
  const elements: fabric.Object[] = [new fabric.Rect({
    left: x, top: y, originX: 'left', originY: 'top', width, height,
    fill: withAlpha(color, TACTICS_ZONE_FILL), stroke: color, strokeWidth: unit * 0.8,
    strokeDashArray: [unit * 2, unit * 1.3],
  })]
  if (zone.label) {
    const fontSize = tacticsZoneLabelSize(zone.label, width, height, unit)
    elements.push(new fabric.Text(zone.label, {
      left: x + width / 2, top: y + fontSize * 0.75, originX: 'center', originY: 'center',
      fill: color, stroke: backdrop, strokeWidth: fontSize * 0.025, fontSize, fontWeight: 'bold', fontFamily: 'sans-serif',
    }))
  }
  return new fabric.Group(elements, { objectCaching: false })
}

export function buildTacticsGraphic(graphic: TacticsGraphic, still?: HTMLImageElement): fabric.Group {
  const { play, output, width, height } = graphic
  const anchor = markerAnchor(graphic)
  const marker = new fabric.Text(MARKER_PREFIX + JSON.stringify(graphic), {
    left: anchor.x, top: anchor.y, originX: 'center', originY: 'center',
    fontSize: 0.001, strokeWidth: 0, opacity: 0,
  })
  const graphics: fabric.Object[] = [marker]
  const cues: fabric.Group[] = []
  const moving: fabric.Group[] = []

  if (output === 'comparison') {
    graphics.push(new fabric.Rect({ left: 0, top: 0, width, height, fill: backdrop, strokeWidth: 0 }))
  }

  playbackSides(output).forEach((side, index) => {
    const board = boardGeometry(graphic, index)
    const { place, x, y, boardWidth, boardHeight, unit } = board
    const color = TACTICS_COLORS[side]
    const scene = play[side]
    if (output === 'comparison') {
      if (still) {
        graphics.push(new fabric.Image(still, {
          left: x, top: y, scaleX: boardWidth / still.naturalWidth, scaleY: boardHeight / still.naturalHeight,
        }))
      }
      graphics.push(new fabric.Rect({
        left: x, top: y, width: boardWidth, height: boardHeight, fill: 'transparent', stroke: color, strokeWidth: unit * 0.5,
      }))
      graphics.push(new fabric.Text(TACTICS_NAMES[side], {
        left: x, top: y - unit * 12, fill: color, fontSize: unit * 8, fontFamily: 'sans-serif', fontWeight: 'bold',
      }))
    }

    for (const zone of scene.zones ?? []) cues.push(zoneShape(zone, board, color))
    for (const lane of scene.lanes) {
      const shapes = laneShapes(lane, board, color)
      if (lane.timing) cues.push(new fabric.Group(shapes, { objectCaching: false }))
      else graphics.push(...shapes)
    }
    const keyPositions = scene.players.flatMap(player => player.keys.map(place))
    if (keyPositions.length > 0) {
      // Bounds include future token positions so saving mid-animation cannot
      // change the group's origin when the project rebuilds Fabric objects.
      const margin = unit * (scene.players.some(player => player.highlight) ? 10 : 6)
      const xs = keyPositions.map(point => point.x)
      const ys = keyPositions.map(point => point.y)
      graphics.push(new fabric.Rect({
        left: Math.min(...xs) - margin, top: Math.min(...ys) - margin,
        width: Math.max(...xs) - Math.min(...xs) + margin * 2,
        height: Math.max(...ys) - Math.min(...ys) + margin * 2,
        strokeWidth: 0, opacity: 0,
      }))
    }
    for (const player of scene.players) {
      const position = place(player.keys[0])
      if (player.keys.length > 1) {
        graphics.push(new fabric.Path(tacticsRoute(player, place), {
          fill: 'transparent', stroke: color, strokeWidth: unit * 0.75, opacity: 0.72,
          strokeDashArray: [unit * 1.2, unit * 1.5], strokeLineCap: 'round', strokeLineJoin: 'round',
        }))
        if (play.ghosts) graphics.push(new fabric.Circle({
          left: position.x, top: position.y, originX: 'center', originY: 'center',
          radius: unit * 4.5, fill: 'transparent', stroke: color, strokeWidth: unit * 0.8,
          opacity: 0.65, strokeDashArray: [unit * 1.5, unit * 1.5],
        }))
      }
      const plate = new fabric.Circle({
        originX: 'center', originY: 'center', radius: unit * 4.2, fill: color,
        stroke: '#0b1724', strokeWidth: unit * 0.8,
      })
      const label = new fabric.Text(player.label || '•', {
        originX: 'center', originY: 'center', fill: '#0b1724', fontFamily: 'sans-serif',
        fontSize: unit * (player.label.length > 2 ? 3.2 : 4.8), fontWeight: 'bold',
      })
      const parts: fabric.Object[] = [plate, label]
      if (player.highlight) parts.unshift(new fabric.Circle({
        originX: 'center', originY: 'center', radius: unit * TACTICS_HIGHLIGHT_RADIUS,
        fill: 'transparent', stroke: color, strokeWidth: unit,
      }))
      moving.push(new fabric.Group(parts, {
        left: position.x, top: position.y, originX: 'center', originY: 'center',
      }))
    }
  })
  const object = new fabric.Group([...graphics, ...cues, ...moving], {
    objectCaching: false, hasControls: false, lockMovementX: true, lockMovementY: true,
  })
  applyTacticsMotion(object, 0)
  return object
}

// Keep the full authored path in the group for its bounds and for serialization.
// During rendering, draw the partial curve and a head facing its current tangent.
function animateLane(group: fabric.Group, lane: TacticsLane, { place, unit }: Board, color: string, motion: TacticsMotion) {
  const shaft = group.item(0)
  if (!(shaft instanceof fabric.Path) || !shaft.pathOffset) return
  const center = shaft.getCenterPoint()
  const x = center.x - shaft.pathOffset.x
  const y = center.y - shaft.pathOffset.y
  const style = tacticsLaneStyle(lane.kind, unit)
  group.objectCaching = false
  group.drawObject = ctx => {
    const progress = tacticsLaneProgress(lane, motion.progress)
    if (progress <= 0) return
    const { from, control, tip, left, right } = tacticsArrow(lane, place, unit * 2, progress)
    ctx.save()
    ctx.translate(x, y)
    ctx.lineWidth = style.width
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineCap = 'round'
    ctx.setLineDash(style.dash)
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.quadraticCurveTo(control.x, control.y, tip.x, tip.y)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(tip.x, tip.y)
    ctx.lineTo(left.x, left.y)
    ctx.lineTo(right.x, right.y)
    ctx.fill()
    ctx.restore()
  }
}

function animateAppearance(object: fabric.Object, appearance: () => { opacity: number; scale?: number }) {
  const draw = object.drawObject
  object.objectCaching = false
  object.drawObject = ctx => {
    const { opacity, scale = 1 } = appearance()
    if (opacity <= 0) return
    ctx.save()
    ctx.globalAlpha *= opacity
    ctx.scale(scale, scale)
    draw.call(object, ctx)
    ctx.restore()
  }
}

function motionFor(object?: fabric.Object): TacticsMotion | null {
  if (!(object instanceof fabric.Group)) return null
  const cached = MOTION.get(object)
  if (cached !== undefined) return cached
  MOTION.set(object, null)
  const objects = object.getObjects()
  const marker = objects[0]
  if (!(marker instanceof fabric.Text) || !marker.text?.startsWith(MARKER_PREFIX)) return null

  try {
    const data = JSON.parse(marker.text.slice(MARKER_PREFIX.length)) as Partial<TacticsGraphic> | null
    if (!data || typeof data.width !== 'number' || !Number.isFinite(data.width) || data.width <= 0
      || typeof data.height !== 'number' || !Number.isFinite(data.height) || data.height <= 0
      || (data.output !== 'actual' && data.output !== 'recommended' && data.output !== 'comparison')) return null
    const play = parseTacticsPlay(data.play)
    if (!play) return null
    const graphic = { play, output: data.output, width: data.width, height: data.height }
    const sides = playbackSides(graphic.output)
    const totalPlayers = sides.reduce((sum, side) => sum + play[side].players.length, 0)
    const totalCues = sides.reduce((sum, side) => sum + (play[side].zones?.length ?? 0) + play[side].lanes.filter(lane => lane.timing).length, 0)
    let nextToken = objects.length - totalPlayers
    let nextCue = nextToken - totalCues
    if (nextCue < 1) return null
    const anchor = markerAnchor(graphic)
    object.set({ objectCaching: false, hasControls: false, lockMovementX: true, lockMovementY: true })
    const motion: TacticsMotion = { graphic, tokens: [], progress: -1 }
    for (const [index, side] of sides.entries()) {
      const board = boardGeometry(graphic, index)
      for (const zone of play[side].zones ?? []) {
        const cue = objects[nextCue++]
        if (!(cue instanceof fabric.Group)) return null
        animateAppearance(cue, () => ({ opacity: tacticsCueOpacity(zone.timing, motion.progress) }))
      }
      for (const lane of play[side].lanes) {
        if (!lane.timing) continue
        const cue = objects[nextCue++]
        if (!(cue instanceof fabric.Group)) return null
        animateLane(cue, lane, board, TACTICS_COLORS[side], motion)
      }
      for (const player of play[side].players) {
        const token = objects[nextToken++]
        if (!(token instanceof fabric.Group)) return null
        if (player.highlight) {
          const highlight = player.highlight
          const ring = token.item(0)
          if (!(ring instanceof fabric.Circle)) return null
          token.objectCaching = false
          animateAppearance(ring, () => tacticsHighlightVisual(highlight, motion.progress))
        }
        const place = (point: TacticsPoint) => {
          const { x, y } = board.place(point)
          return { x: x + (marker.left ?? 0) - anchor.x, y: y + (marker.top ?? 0) - anchor.y }
        }
        motion.tokens.push({ player, object: token, place })
      }
    }
    MOTION.set(object, motion)
    return motion
  } catch {
    return null
  }
}

export function readTacticsGraphic(object?: fabric.Object): TacticsGraphic | undefined {
  return motionFor(object)?.graphic
}

export function applyTacticsMotion(object: fabric.Object, progress: number): boolean {
  const motion = motionFor(object)
  if (!motion || !Number.isFinite(progress)) return false
  const bounded = Math.max(0, Math.min(1, progress))
  if (motion.progress === bounded) return false
  for (const token of motion.tokens) {
    const { x, y } = token.place(tacticsPosition(token.player, bounded))
    token.object.set({ left: x, top: y })
  }
  motion.progress = bounded
  object.dirty = true
  return true
}
