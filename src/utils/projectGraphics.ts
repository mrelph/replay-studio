import { fabric } from '@/lib/fabric'
import { looks, useGraphicsStore, type GraphicsKit } from '@/stores/graphicsStore'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { restyleTactic } from '@/components/Canvas/tools/tacticalStyle'
import { finishCalloutEdit } from '@/components/Canvas/tools/calloutEdit'
import { readGraphicTitle, restyleTitle } from './titleGraphics'
import { recolorBroadcastGraphic, restyleObject, STYLED_TOOL_TYPES } from './annotationStyle'
import { withAlpha, surfaceParts } from './surfaceShape'
import { calloutParts } from './calloutGeometry'
import { applyDash } from './lineDash'

const tactical = new Set(['passing-corridor', 'defensive-triangle', 'route-comparison'])

export function restyleDrawing({ object, toolType, dashed }: Pick<Annotation, 'object' | 'toolType' | 'dashed'>, kit: GraphicsKit, keepColors: boolean) {
  const look = looks[kit.style]
  const group = object instanceof fabric.Group ? object : null
  if (group && readGraphicTitle(group)) {
    restyleTitle(group, kit)
    return
  }
  if (group && tactical.has(toolType)) {
    const [first, second, detail] = group.getObjects()
    const actual = first instanceof fabric.Group ? first.item(0)?.stroke : second?.stroke
    const suggested = second instanceof fabric.Group ? second.item(0)?.stroke : detail?.stroke
    const primary = keepColors && actual || kit.primary
    if (toolType !== 'route-comparison') first?.set('fill', withAlpha(primary, look.fill))
    restyleTactic(group, toolType, primary, keepColors && suggested || kit.accent, look.ink)
    return
  }
  if (toolType === 'spotlight') {
    if (!keepColors) object.set({ stroke: kit.primary, fill: withAlpha(kit.primary, 0.08) })
    return
  }
  if (!STYLED_TOOL_TYPES.has(toolType)) return

  // Preserve the shape, rotation, duration and layer. Contrast plates, numbers
  // and callout labels keep their own legible foregrounds.
  const surface = group && (toolType === 'zone' || toolType === 'ring') ? surfaceParts(group) : null
  if (surface && group) {
    const ink = keepColors && surface.outline.stroke || kit.primary
    surface.fill.set('fill', withAlpha(ink, look.fill))
    surface.outline.set('stroke', ink)
    const rim = group.getObjects()[2]
    if (rim) {
      if (!keepColors) rim.set('stroke', kit.accent)
      rim.set('opacity', kit.style === 'minimal' ? 0 : 1)
    }
  } else if (!keepColors && !recolorBroadcastGraphic(object, toolType, kit.primary)) {
    const callout = toolType === 'callout' && calloutParts(object)
    if (callout) {
      callout.dot.set('fill', kit.primary)
      callout.leader.set('stroke', kit.primary)
    } else if (toolType === 'text') {
      object.set('fill', kit.primary)
    } else if (group) {
      for (const part of group.getObjects()) {
        if (part.stroke) part.set('stroke', kit.primary)
        else if (part.fill && part.fill !== 'transparent') part.set('fill', kit.primary)
      }
    } else object.set('stroke', kit.primary)
  }
  restyleObject(object, toolType, look.ink)
  if (dashed) applyDash(object, toolType, true)
}

/** One snapshot for the kit and the entire canvas, even across hidden layers. */
export function applyGraphics(kit: GraphicsKit, scope: 'new' | 'style' | 'team') {
  finishCalloutEdit()
  const { canvas, isRestoring, saveState, annotations } = useDrawingStore.getState()
  if (!canvas || isRestoring) return false
  useVideoStore.getState().videoElement?.pause()
  canvas.discardActiveObject()
  saveState()
  if (scope !== 'new') {
    for (const ann of annotations) restyleDrawing(ann, kit, scope === 'style')
    useDrawingStore.setState({ annotations: [...annotations] })
  }
  useGraphicsStore.getState().load(kit)
  canvas.requestRenderAll()
  return true
}
