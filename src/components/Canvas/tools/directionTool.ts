import { fabric } from '@/lib/fabric'
import { restyleObject, type AnnotationStyle } from '@/utils/annotationStyle'
import { GRAPHICS_PRESETS, type GraphicsPreset } from '@/utils/graphicsPresets'
import { applyDash } from '@/utils/lineDash'
import type { CanvasTool, ToolContext, ToolPoint } from './types'

export type DirectionTool = 'arrow' | 'arc-arrow' | 'pass'

interface DirectionOptions {
  start: ToolPoint
  end: ToolPoint
  control?: ToolPoint
  tool: DirectionTool
  color: string
  strokeWidth: number
  style: AnnotationStyle
  graphics?: GraphicsPreset
  dashed?: boolean
}

function pointBetween(a: ToolPoint, b: ToolPoint, fraction: number): ToolPoint {
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }
}

/** Tip at the pointer, with the shaft ending at the neck of the head. */
export function buildDirection({ start, end, control, tool, color, strokeWidth, style, graphics = GRAPHICS_PRESETS.broadcast, dashed = false }: DirectionOptions): fabric.Group {
  const passing = tool === 'pass'
  const width = Math.max(3, strokeWidth * (passing ? 0.8 : 1))
  const tangent = control ?? start
  const tangentLength = Math.hypot(end.x - tangent.x, end.y - tangent.y) || 1
  const ux = (end.x - tangent.x) / tangentLength
  const uy = (end.y - tangent.y) / tangentLength
  const span = Math.hypot(end.x - start.x, end.y - start.y)
  const length = Math.min(span * 0.42, Math.max(12, graphics.arrowHead * width))
  const wing = length * (passing ? 0.43 : 0.42)
  const neck = length * (passing ? 0.15 : 0.65)
  const left = { x: end.x - ux * length - uy * wing, y: end.y - uy * length + ux * wing }
  const right = { x: end.x - ux * length + uy * wing, y: end.y - uy * length - ux * wing }
  const fraction = 1 - neck / (control ? 2 * tangentLength : tangentLength)
  const shorterControl = pointBetween(start, tangent, fraction)
  const shaftEnd = control
    ? pointBetween(shorterControl, pointBetween(control, end, fraction), fraction)
    : pointBetween(start, end, fraction)
  const stroke = { stroke: color, strokeWidth: width, strokeLineCap: 'round' as const, fill: 'transparent' }
  const shaft = control
    ? new fabric.Path(`M ${start.x} ${start.y} Q ${shorterControl.x} ${shorterControl.y} ${shaftEnd.x} ${shaftEnd.y}`, stroke)
    : new fabric.Line([start.x, start.y, shaftEnd.x, shaftEnd.y], stroke)
  const head = new fabric.Path(
    passing
      ? `M ${left.x} ${left.y} L ${end.x} ${end.y} L ${right.x} ${right.y}`
      : `M ${end.x} ${end.y} L ${left.x} ${left.y} L ${end.x - ux * neck} ${end.y - uy * neck} L ${right.x} ${right.y} Z`,
    passing ? { ...stroke, strokeLineJoin: 'round' } : { fill: color, strokeWidth: 0 },
  )
  const group = new fabric.Group([shaft, head])
  applyDash(group, tool, dashed || passing)
  restyleObject(group, tool, style)
  return group
}

/** The drag's greatest deviation from the chord sets the quadratic bend. */
function arcControl(start: ToolPoint, end: ToolPoint, points: ToolPoint[]): ToolPoint {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy) || 1
  const px = -dy / length
  const py = dx / length
  let deviation = 0
  for (const point of points) {
    const distance = (point.x - start.x) * px + (point.y - start.y) * py
    if (Math.abs(distance) > Math.abs(deviation)) deviation = distance
  }
  const midpoint = pointBetween(start, end, 0.5)
  return { x: midpoint.x + px * deviation * 2, y: midpoint.y + py * deviation * 2 }
}

export function createDirectionTool(tool: DirectionTool): CanvasTool {
  let points: ToolPoint[] = []
  let canvas: fabric.Canvas | null = null
  let preview: fabric.Group | null = null

  const removePreview = () => {
    if (preview && canvas?.getContext()) canvas.remove(preview)
    preview = null
  }

  const clear = () => {
    removePreview()
    canvas = null
    points = []
  }

  const shape = (ctx: ToolContext, end: ToolPoint) => buildDirection({
    start: points[0], end, tool,
    control: tool === 'arc-arrow' ? arcControl(points[0], end, points) : undefined,
    color: ctx.color, strokeWidth: ctx.strokeWidth, style: ctx.style,
    graphics: ctx.graphics, dashed: ctx.lineDash === 'dashed',
  })

  const show = (ctx: ToolContext, end: ToolPoint) => {
    removePreview()
    if (Math.hypot(end.x - points[0].x, end.y - points[0].y) < 1) return
    preview = shape(ctx, end)
    preview.set({ selectable: false, evented: false, excludeFromExport: true })
    ctx.canvas.add(preview)
    ctx.canvas.requestRenderAll()
  }

  return {
    onDown(ctx, point) {
      clear()
      canvas = ctx.canvas
      points = [point]
    },
    onMove(ctx, point) {
      if (canvas !== ctx.canvas || points.length === 0) return
      points.push(point)
      show(ctx, point)
    },
    onUp(ctx, point) {
      if (canvas !== ctx.canvas || points.length === 0) return
      const length = Math.hypot(point.x - points[0].x, point.y - points[0].y)
      if (length * ctx.canvas.getZoom() >= 3) {
        const arrow = shape(ctx, point)
        clear()
        ctx.commit(arrow, tool)
      } else {
        clear()
      }
    },
    onColorChange(ctx) {
      if (canvas === ctx.canvas && points.length > 1) show(ctx, points[points.length - 1])
    },
    cancel: clear,
    isBusy: () => points.length > 0,
  }
}
