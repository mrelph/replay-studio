import { fabric } from '@/lib/fabric'
import { GRAPHICS_PRESETS, type GraphicsPreset } from '@/utils/graphicsPresets'
import { dashPattern } from '@/utils/lineDash'
import { buildSurfaceShape, withAlpha } from '@/utils/surfaceShape'
import { zonePathData } from '@/utils/zoneGeometry'
import type { AnnotationStyle } from '@/utils/annotationStyle'
import { comparisonAccent, restyleTactic } from './tacticalStyle'
import type { ToolPoint } from './types'

export type TacticalSurface = 'passing-corridor' | 'defensive-triangle'
export type TacticalTool = TacticalSurface | 'route-comparison'

export interface TacticalPaint {
  color: string
  strokeWidth: number
  style: AnnotationStyle
  graphics?: GraphicsPreset
}

const point = ({ x, y }: ToolPoint) => `${x} ${y}`

export function buildTacticalSurface(tool: TacticalSurface, start: ToolPoint, end: ToolPoint, paint: TacticalPaint): fabric.Group {
  const { color, strokeWidth, style, graphics = GRAPHICS_PRESETS.broadcast } = paint
  const length = Math.hypot(end.x - start.x, end.y - start.y)
  const dx = (end.x - start.x) / length
  const dy = (end.y - start.y) / length
  const at = (along: number, across: number): ToolPoint => ({
    x: start.x + dx * along - dy * across,
    y: start.y + dy * along + dx * across,
  })

  let corners: ToolPoint[]
  let detailPath: string
  if (tool === 'passing-corridor') {
    const halfWidth = Math.min(length * 0.2, strokeWidth * 3.5)
    corners = [at(0, -halfWidth * 0.65), at(length, -halfWidth), at(length, halfWidth), at(0, halfWidth * 0.65)]
    const neck = Math.min(halfWidth * 0.75, length * 0.12)
    const tip = at(length * 0.8, 0)
    detailPath = `M ${point(at(length * 0.16, 0))} L ${point(tip)} M ${point(at(length * 0.8 - neck, -neck))} L ${point(tip)} L ${point(at(length * 0.8 - neck, neck))}`
  } else {
    const halfWidth = length * 0.48
    corners = [at(0, -halfWidth), end, at(0, halfWidth)]
    detailPath = corners.map((corner, index) => {
      const inset = (neighbor: ToolPoint) => {
        const span = Math.hypot(neighbor.x - corner.x, neighbor.y - corner.y)
        const t = Math.min(0.24, strokeWidth * 3 / span)
        return { x: corner.x + (neighbor.x - corner.x) * t, y: corner.y + (neighbor.y - corner.y) * t }
      }
      return `M ${point(inset(corners[(index + 2) % 3]))} L ${point(corner)} L ${point(inset(corners[(index + 1) % 3]))}`
    }).join(' ')
  }

  const outlinePath = zonePathData(corners)
  const fill = new fabric.Path(outlinePath, { fill: withAlpha(color, graphics.zoneFill), strokeWidth: 0 })
  const outline = new fabric.Path(outlinePath, { fill: 'transparent', stroke: color, strokeWidth, strokeLineJoin: 'round' })
  const detail = new fabric.Path(detailPath, {
    fill: 'transparent', stroke: graphics.colors[1], strokeWidth: Math.max(1, strokeWidth * 0.45),
    strokeLineCap: 'round', strokeLineJoin: 'round',
  })
  const group = buildSurfaceShape(fill, outline, detail)
  restyleTactic(group, tool, color, graphics.colors[1], style)
  return group
}

/** Round the joins in the pointer trace while keeping both endpoints fixed. */
function routePath(points: ToolPoint[]): string {
  const parts = [`M ${point(points[0])}`]
  for (let i = 1; i < points.length - 1; i++) {
    const current = points[i]
    const next = points[i + 1]
    parts.push(`Q ${point(current)} ${(current.x + next.x) / 2} ${(current.y + next.y) / 2}`)
  }
  parts.push(`L ${point(points[points.length - 1])}`)
  return parts.join(' ')
}

function routeArrow(points: ToolPoint[], color: string, strokeWidth: number, arrowHead: number, dashed: boolean): fabric.Group {
  const tip = points[points.length - 1]
  const previous = points[points.length - 2]
  const tangent = Math.hypot(tip.x - previous.x, tip.y - previous.y)
  const length = points.slice(1).reduce((sum, next, i) => sum + Math.hypot(next.x - points[i].x, next.y - points[i].y), 0)
  const dx = (tip.x - previous.x) / tangent
  const dy = (tip.y - previous.y) / tangent
  const headLength = Math.min(length * 0.38, Math.max(9, strokeWidth * arrowHead))
  const headWidth = headLength * 0.48
  const back = { x: tip.x - dx * headLength, y: tip.y - dy * headLength }
  const left = { x: back.x - dy * headWidth, y: back.y + dx * headWidth }
  const right = { x: back.x + dy * headWidth, y: back.y - dx * headWidth }
  const inset = Math.min(headLength * 0.5, tangent * 0.5)
  const shaftEnd = { x: tip.x - dx * inset, y: tip.y - dy * inset }

  const shaft = new fabric.Path(routePath([...points.slice(0, -1), shaftEnd]), {
    fill: 'transparent', stroke: color, strokeWidth, strokeLineJoin: 'round',
    strokeLineCap: dashed ? 'butt' : 'round',
    strokeDashArray: dashed ? dashPattern(strokeWidth) : undefined,
    strokeUniform: dashed,
  })
  const head = new fabric.Path(zonePathData([tip, left, right]), { fill: color, strokeWidth: 0 })
  return new fabric.Group([shaft, head])
}

export function buildRouteComparison(actual: ToolPoint[], recommended: ToolPoint[] | null, paint: TacticalPaint): fabric.Group {
  const { color, strokeWidth, style, graphics = GRAPHICS_PRESETS.broadcast } = paint
  const accent = comparisonAccent(color, graphics.colors[1])
  const routes = [routeArrow(actual, color, strokeWidth, graphics.arrowHead, false)]
  if (recommended) routes.push(routeArrow(recommended, accent, strokeWidth, graphics.arrowHead, true))
  const group = new fabric.Group(routes)
  restyleTactic(group, 'route-comparison', color, accent, style)
  return group
}
