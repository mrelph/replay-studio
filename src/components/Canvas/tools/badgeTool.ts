import { fabric } from '@/lib/fabric'
import { restyleObject, type AnnotationStyle } from '@/utils/annotationStyle'
import type { CanvasTool, ToolPoint } from './types'

interface BadgeOptions {
  at: ToolPoint
  number: string
  color: string
  strokeWidth: number
  scale: number
  style: AnnotationStyle
}

export function buildBadge({ at, number, color, strokeWidth, scale, style }: BadgeOptions): fabric.Group {
  const center = { left: at.x, top: at.y, originX: 'center', originY: 'center' } as const
  const plate = new fabric.Circle({
    ...center,
    radius: 27 * scale,
    fill: '#0B1E2C',
    stroke: color,
    strokeWidth: Math.min(5 * scale, strokeWidth),
  })
  const label = new fabric.IText(number, {
    ...center,
    fontFamily: 'Arial',
    fontSize: 25 * scale,
    fontWeight: 'bold',
    fill: '#F5F8FC',
    strokeWidth: 0,
  })
  const badge = new fabric.Group([plate, label])
  restyleObject(badge, 'badge', style)
  return badge
}

export const badgeTool: CanvasTool = {
  onDown(ctx, at) {
    const height = ctx.canvas.getHeight() / ctx.canvas.getZoom()
    const scale = Math.min(2, Math.max(0.65, height / 1080))
    ctx.commit(buildBadge({
      at,
      number: ctx.badgeNumber ?? '1',
      color: ctx.color,
      strokeWidth: ctx.strokeWidth,
      style: ctx.style,
      scale,
    }), 'badge')
  },
}
