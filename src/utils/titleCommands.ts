import type { fabric } from 'fabric'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useGraphicsStore, type GraphicsKit } from '@/stores/graphicsStore'
import { useToolStore } from '@/stores/toolStore'
import { useVideoStore } from '@/stores/videoStore'
import { buildTitle, placeTitle, readGraphicTitle, titleTimelineName, type GraphicTitle } from './titleGraphics'

function replaceTitle(canvas: fabric.Canvas, annotation: Annotation, replacement: fabric.Group, title: GraphicTitle) {
  const state = useDrawingStore.getState()
  const object = annotation.object
  const index = canvas.getObjects().indexOf(object)
  if (index < 0 || canvas.getActiveObject() !== object) return

  const {
    originX, originY, left, top, scaleX, scaleY, skewX, skewY, flipX, flipY, angle,
    visible, opacity, selectable, evented, lockMovementX, lockMovementY,
  } = object
  replacement.set({
    originX, originY, left, top, scaleX, scaleY, skewX, skewY, flipX, flipY, angle,
    visible, opacity, selectable, evented, lockMovementX, lockMovementY,
  })
  replacement.setCoords()
  Object.assign(replacement, { replayAnnotationId: annotation.id })
  const before = readGraphicTitle(object)
  const name = !annotation.name || (before && annotation.name === titleTimelineName(before))
    ? titleTimelineName(title) : annotation.name

  state.saveState()
  canvas.discardActiveObject()
  canvas.remove(object)
  canvas.insertAt(replacement, index, false)
  state.updateAnnotation(annotation.id, { object: replacement, name })
  state.selectAnnotation(annotation.id)
}

export async function commitTitle(title: GraphicTitle, kit: GraphicsKit, selection?: Annotation): Promise<void> {
  const { canvas, activeLayerId, isRestoring, restoreToken } = useDrawingStore.getState()
  const { teamRevision } = useGraphicsStore.getState()
  if (!canvas || isRestoring) throw new Error('Open a video before placing a graphic.')

  const video = useVideoStore.getState()
  const startTime = selection ? 0 : video.captureDrawFrame()
  const zoom = canvas.getZoom()
  const width = canvas.getWidth() / zoom
  const height = canvas.getHeight() / zoom
  if (!(width > 0 && height > 0)) throw new Error('Wait for the video to load.')

  let logo: HTMLImageElement | undefined
  if (title.kind === 'logo') {
    if (!kit.logo) throw new Error('Choose a team logo in Look.')
    logo = new Image()
    logo.src = kit.logo
    try {
      await logo.decode()
    } catch {
      throw new Error('The team logo could not be opened. Choose another image in Look.')
    }
  }

  const state = useDrawingStore.getState()
  if (state.canvas !== canvas || state.isRestoring || state.restoreToken !== restoreToken || useVideoStore.getState().videoElement !== video.videoElement) return
  if (useGraphicsStore.getState().teamRevision !== teamRevision) return
  const liveSelection = selection && state.annotations.find((item) => item.id === selection.id && item.object === selection.object)
  if (selection && !liveSelection) return
  const group = buildTitle(title, kit, logo)
  if (liveSelection) {
    replaceTitle(canvas, liveSelection, group, title)
    return
  }

  const maxDuration = video.duration > 0 ? video.duration : Infinity
  const shownDuration = title.kind === 'logo' ? 6 : 4
  placeTitle(group, title.kind, width, height)
  const id = `${title.kind}-${crypto.randomUUID()}`
  useToolStore.getState().setCurrentTool('select')
  state.addAnnotation({
    id,
    object: group,
    name: titleTimelineName(title),
    layer: activeLayerId,
    toolType: title.kind,
    startTime,
    endTime: Math.max(startTime, Math.min(maxDuration, startTime + shownDuration)),
    fadeIn: 0,
    fadeOut: 0.18,
  })
  state.selectAnnotation(id)
}
