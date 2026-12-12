import { fabric } from '@/lib/fabric'
import { surfaceParts, withAlpha } from '@/utils/surfaceShape'

export interface SpotlightLighting {
  dim: number
  glow: number
}

export interface AnnotationMotion {
  toolType?: string
  drawIn?: number
  pulse?: boolean
  spotlightLighting?: SpotlightLighting
}

export const DEFAULT_SPOTLIGHT_LIGHTING: Readonly<SpotlightLighting> = { dim: 0.46, glow: 0.5 }
const PULSE_DURATION = 0.9

function unit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
}

export function supportsPulse(toolType: string | undefined): boolean {
  return toolType === 'ring' || toolType === 'spotlight'
}

/** A brief emphasis once the graphic has finished appearing. */
export function annotationPulseAt(annotation: AnnotationMotion, elapsed: number): number {
  if (!annotation.pulse || !supportsPulse(annotation.toolType)) return 0
  const phase = (elapsed - Math.max(0, annotation.drawIn ?? 0)) / PULSE_DURATION
  if (!(phase > 0 && phase < 1)) return 0
  return Math.sin(2 * Math.PI * phase) ** 2 * (1 - 0.75 * phase)
}

interface MotionAppearance {
  pulse: number
  dim: number
  glow?: number
}

const motion = new WeakMap<fabric.Object, MotionAppearance>()
const spotlightCanvases = new WeakSet<fabric.StaticCanvas>()

interface DimmedSpotlight {
  object: fabric.Ellipse
  alpha: number
}

function traceSpotlight(ctx: CanvasRenderingContext2D, canvas: fabric.StaticCanvas, object: fabric.Ellipse): void {
  ctx.save()
  ctx.transform(...(canvas.viewportTransform as [number, number, number, number, number, number]))
  ctx.transform(...(object.calcTransformMatrix() as [number, number, number, number, number, number]))
  ctx.ellipse(0, 0, object.rx ?? 0, object.ry ?? 0, 0, 0, Math.PI * 2)
  ctx.restore()
}

/** Render the dimming underneath every graphic, leaving all active spotlight holes clear. */
function installSpotlightDimming(canvas: fabric.StaticCanvas): void {
  if (spotlightCanvases.has(canvas)) return
  spotlightCanvases.add(canvas)
  let mask: HTMLCanvasElement | null = null
  canvas.on('before:render', (event) => {
    const { ctx } = event as typeof event & { ctx: CanvasRenderingContext2D }
    const spotlights = canvas.getObjects().flatMap<DimmedSpotlight>((object) => {
      if (!(object instanceof fabric.Ellipse) || !object.visible || !(object.rx && object.ry)) return []
      const alpha = (motion.get(object)?.dim ?? 0) * (object.opacity ?? 1)
      return alpha > 0 ? [{ object, alpha }] : []
    })
    if (spotlights.length === 0) return

    const { width, height } = ctx.canvas
    const transform = ctx.getTransform()
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)

    if (spotlights.length === 1) {
      const [{ object, alpha }] = spotlights
      ctx.beginPath()
      ctx.rect(0, 0, width, height)
      ctx.setTransform(transform)
      traceSpotlight(ctx, canvas, object)
      ctx.fillStyle = `rgba(0,0,0,${alpha})`
      ctx.fill('evenodd')
    } else {
      // Compositing the holes independently keeps overlapping spotlights clear.
      mask ??= ctx.canvas.ownerDocument.createElement('canvas')
      if (mask.width !== width) mask.width = width
      if (mask.height !== height) mask.height = height
      const maskCtx = mask.getContext('2d')
      if (maskCtx) {
        maskCtx.clearRect(0, 0, width, height)
        const alpha = Math.max(...spotlights.map((spotlight) => spotlight.alpha))
        maskCtx.fillStyle = `rgba(0,0,0,${alpha})`
        maskCtx.fillRect(0, 0, width, height)
        maskCtx.save()
        maskCtx.setTransform(transform)
        maskCtx.globalCompositeOperation = 'destination-out'
        maskCtx.fillStyle = '#000'
        for (const { object } of spotlights) {
          maskCtx.beginPath()
          traceSpotlight(maskCtx, canvas, object)
          maskCtx.fill()
        }
        maskCtx.restore()
        ctx.drawImage(mask, 0, 0)
      }
    }

    ctx.restore()
  })
}

function installMotionStroke(object: fabric.Object, stroke: fabric.Object, spotlight: boolean): void {
  const render = object.render
  object.render = function (ctx) {
    const appearance = motion.get(object)
    if (!appearance || (appearance.pulse === 0 && appearance.glow === undefined)) {
      render.call(this, ctx)
      return
    }
    const { pulse, glow } = appearance
    const { shadow, strokeWidth, objectCaching } = stroke
    const groupCaching = object.objectCaching
    const color = typeof stroke.stroke === 'string' ? stroke.stroke : '#ffffff'
    const glowStrength = Math.min(1, (glow ?? (spotlight ? 0.5 : 0)) + pulse * 0.65)
    stroke.shadow = glowStrength > 0
      ? new fabric.Shadow({ color: withAlpha(color, 0.45 + glowStrength * 0.55), blur: 32 * glowStrength, affectStroke: true })
      : undefined
    stroke.strokeWidth = (strokeWidth ?? 1) * (1 + pulse * 0.65)
    stroke.objectCaching = false
    object.objectCaching = false
    try {
      render.call(this, ctx)
    } finally {
      stroke.strokeWidth = strokeWidth
      stroke.shadow = shadow
      stroke.objectCaching = objectCaching
      object.objectCaching = groupCaching
    }
  }
}

/** Store transient presentation state without changing the authored Fabric geometry or saved style. */
export function applyAnnotationMotion(object: fabric.Object, annotation: AnnotationMotion, pulse: number): boolean {
  if (!supportsPulse(annotation.toolType)) return false
  const spotlight = annotation.toolType === 'spotlight' && object instanceof fabric.Ellipse
  const lighting = spotlight ? annotation.spotlightLighting : undefined
  const next: MotionAppearance = {
    pulse: annotation.pulse === true ? unit(pulse) : 0,
    dim: lighting ? unit(lighting.dim) : 0,
    glow: lighting ? unit(lighting.glow) : undefined,
  }
  const previous = motion.get(object)
  if (!previous && next.pulse === 0 && !lighting) return false
  if (!previous) {
    const stroke = spotlight ? object : surfaceParts(object)?.outline
    if (stroke) installMotionStroke(object, stroke, spotlight)
  }
  if (next.dim > 0 && object.canvas) installSpotlightDimming(object.canvas)
  if (previous?.pulse === next.pulse && previous?.dim === next.dim && previous?.glow === next.glow) return false
  motion.set(object, next)
  return true
}
