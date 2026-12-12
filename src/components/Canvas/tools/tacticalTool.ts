import { buildRouteComparison, buildTacticalSurface, type TacticalTool } from './tacticalGeometry'
import type { CanvasTool, ToolContext, ToolPoint } from './types'

const MIN_DRAG_PX = 5
const SAMPLE_PX = 3
const distance = (a: ToolPoint, b: ToolPoint) => Math.hypot(b.x - a.x, b.y - a.y)

export function createTacticalTool(tool: TacticalTool): CanvasTool {
  let canvas: fabric.Canvas | null = null
  let preview: fabric.Group | null = null
  let points: ToolPoint[] = []
  let pointer: ToolPoint | null = null
  let actual: ToolPoint[] | null = null

  const removePreview = () => {
    if (preview && canvas?.getContext()) canvas.remove(preview)
    preview = null
  }

  const clear = (ctx: ToolContext) => {
    removePreview()
    canvas = null
    points = []
    pointer = null
    actual = null
    ctx.setHint?.(null)
  }

  const surface = (ctx: ToolContext, minDistance: number) => {
    const start = points[0]
    return tool !== 'route-comparison' && start && pointer && distance(start, pointer) * ctx.canvas.getZoom() >= minDistance
      ? buildTacticalSurface(tool, start, pointer, ctx)
      : null
  }

  const trace = (ctx: ToolContext, minDistance: number): ToolPoint[] | null => {
    if (!pointer || points.length === 0) return null
    const last = points[points.length - 1]
    const route = distance(last, pointer) > 0 ? [...points, pointer] : points
    const length = route.slice(1).reduce((sum, next, i) => sum + distance(route[i], next), 0)
    return length * ctx.canvas.getZoom() >= minDistance ? route : null
  }

  const show = (ctx: ToolContext) => {
    if (canvas !== ctx.canvas) return
    removePreview()
    if (tool === 'route-comparison') {
      const current = trace(ctx, 1)
      const first = actual ?? current
      if (first) preview = buildRouteComparison(first, actual ? current : null, ctx)
    } else {
      preview = surface(ctx, 1)
    }
    if (preview) {
      preview.set({ selectable: false, evented: false, excludeFromExport: true })
      ctx.canvas.add(preview)
    }
    ctx.canvas.requestRenderAll()
  }

  const isBusy = () => points.length > 0 || actual !== null

  return {
    onDown(ctx, point) {
      if (canvas !== ctx.canvas) clear(ctx)
      canvas = ctx.canvas
      points = [point]
      pointer = point
    },
    onMove(ctx, point) {
      if (canvas !== ctx.canvas || points.length === 0) return
      pointer = point
      if (tool === 'route-comparison' && distance(points[points.length - 1], point) * ctx.canvas.getZoom() >= SAMPLE_PX) points.push(point)
      show(ctx)
    },
    onUp(ctx, point) {
      if (canvas !== ctx.canvas || points.length === 0) return
      pointer = point
      if (tool !== 'route-comparison') {
        const shape = surface(ctx, MIN_DRAG_PX)
        clear(ctx)
        if (shape) ctx.commit(shape, tool)
        return
      }
      const route = trace(ctx, MIN_DRAG_PX)
      if (route && actual) {
        const shape = buildRouteComparison(actual, route, ctx)
        clear(ctx)
        ctx.commit(shape, tool)
      } else if (actual || route) {
        actual = actual ?? route
        points = []
        pointer = null
        ctx.setHint?.('Drag the recommended route. Esc cancels.')
        show(ctx)
      } else {
        clear(ctx)
      }
    },
    onKey(ctx, event) {
      if (event.key !== 'Escape' || !isBusy()) return false
      clear(ctx)
      return true
    },
    onColorChange: show,
    cancel: clear,
    isBusy,
  }
}
