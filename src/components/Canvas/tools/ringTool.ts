import { fabric } from '@/lib/fabric'
import { restyleObject, type AnnotationStyle } from '@/utils/annotationStyle'
import type { GraphicsPreset } from '@/utils/graphicsPresets'
import { buildSurfaceShape, withAlpha } from '@/utils/surfaceShape'
import { RING_CLICK_RX, RING_FILL_ALPHA, RING_FLATTEN, ringRadii } from '@/utils/ringGeometry'
import type { CanvasTool, ToolContext, ToolPoint } from './types'

/** Pointer travel below this is a click, which places a ring of RING_CLICK_RX. */
const CLICK_SLOP = 4

/** A disposed Fabric canvas has no drawing context; touching its objects would schedule a render that throws. */
const isLive = (canvas: fabric.Canvas) => Boolean(canvas.getContext())

export interface RingOptions {
  center: ToolPoint
  rx: number
  ry: number
  color: string
  strokeWidth: number
  style: AnnotationStyle
  graphics?: GraphicsPreset
}

/** The two base ellipses keep the original geometry. Presets add a fine front rim inside the outline. */
export function buildRing({ center, rx, ry, color, strokeWidth, style, graphics }: RingOptions): fabric.Group {
  const fill = new fabric.Ellipse({
    left: center.x,
    top: center.y,
    originX: 'center',
    originY: 'center',
    rx,
    ry,
    fill: withAlpha(color, graphics?.ringFill ?? RING_FILL_ALPHA),
    strokeWidth: 0,
  })
  const outline = new fabric.Ellipse({
    left: center.x,
    top: center.y,
    originX: 'center',
    originY: 'center',
    rx,
    ry,
    fill: 'transparent',
    stroke: color,
    strokeWidth,
  })
  const details: fabric.Object[] = []
  if (graphics && rx > strokeWidth * 2 && ry > strokeWidth) {
    const h = rx - strokeWidth
    const v = ry - strokeWidth * 0.65
    const rim = new fabric.Path(
      `M ${center.x - h} ${center.y} A ${h} ${v} 0 0 0 ${center.x + h} ${center.y}`,
      {
        fill: 'transparent',
        stroke: withAlpha(graphics.colors[1], 0.85),
        strokeWidth: Math.max(1, strokeWidth * 0.32),
        strokeLineCap: 'round',
      },
    )
    details.push(rim)
  }
  const ring = buildSurfaceShape(fill, outline, ...details)
  restyleObject(ring, 'ring', style)
  return ring
}

export function createRingTool(): CanvasTool {
  let center: ToolPoint | null = null
  let preview: fabric.Group | null = null
  let previewCanvas: fabric.Canvas | null = null
  let dragged = false
  let lastPointer: ToolPoint | null = null

  const ringAt = (ctx: ToolContext, pointer: ToolPoint, interactive: boolean) => {
    const at = center as ToolPoint
    const logicalHeight = ctx.canvas.getHeight() / ctx.canvas.getZoom()
    const depth = ctx.graphics?.ringDepth
    const scale = Math.min(2, Math.max(0.65, logicalHeight / 1080))
    const rx = dragged ? ringRadii(at, pointer).rx : RING_CLICK_RX * scale
    // A higher area of the floor is further from the camera and is foreshortened.
    const floorPosition = Math.min(1, Math.max(0, at.y / logicalHeight))
    const ry = depth === undefined ? rx / RING_FLATTEN : rx * depth * (0.72 + 0.48 * floorPosition)
    const ring = buildRing({ center: at, rx, ry, color: ctx.color, strokeWidth: ctx.strokeWidth, style: ctx.style, graphics: ctx.graphics })
    ring.set({ selectable: interactive, evented: interactive, excludeFromExport: !interactive })
    return ring
  }

  const removePreview = () => {
    if (preview && previewCanvas && isLive(previewCanvas)) {
      previewCanvas.remove(preview)
      previewCanvas.requestRenderAll()
    }
    preview = null
    previewCanvas = null
  }

  const showPreview = (ctx: ToolContext, pointer: ToolPoint) => {
    removePreview()
    lastPointer = pointer
    preview = ringAt(ctx, pointer, false)
    previewCanvas = ctx.canvas
    ctx.canvas.add(preview)
    ctx.canvas.requestRenderAll()
  }

  const clear = () => {
    removePreview()
    center = null
    dragged = false
    lastPointer = null
  }

  return {
    onDown(ctx, p) {
      clear()
      center = { x: p.x, y: p.y }
      showPreview(ctx, p)
    },
    onMove(ctx, p) {
      if (!center) return
      if (Math.hypot(p.x - center.x, p.y - center.y) >= CLICK_SLOP) dragged = true
      showPreview(ctx, p)
    },
    onUp(ctx, p) {
      if (!center) return
      if (Math.hypot(p.x - center.x, p.y - center.y) >= CLICK_SLOP) dragged = true
      const ring = ringAt(ctx, p, true)
      clear()
      ctx.commit(ring, 'ring')
    },
    onColorChange(ctx) {
      if (center && lastPointer) showPreview(ctx, lastPointer)
    },
    cancel() {
      clear()
    },
    isBusy() {
      return center !== null
    },
  }
}

export const ringTool = createRingTool()
