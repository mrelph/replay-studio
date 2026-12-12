import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useToolStore } from '@/stores/toolStore'
import { useVideoStore } from '@/stores/videoStore'
import { findFreezeCarrierAt } from './freezeFrame'
import { frameIndexAt, lastTimeInFrame } from './frames'
import { sequenceDrawings, sequenceFrame } from './freezeSequence'
import { buildTacticsGraphic } from './tacticsFabric'
import type { TacticsOutput, TacticsPlay } from './tactics'

export interface TacticsFrame {
  time: number
  width: number
  height: number
  video: HTMLVideoElement
  source: string
}

export function addTacticsGraphic(
  play: TacticsPlay,
  output: TacticsOutput,
  frame: TacticsFrame,
  still?: HTMLImageElement,
  editing?: Annotation,
): boolean {
  const drawing = useDrawingStore.getState()
  const video = useVideoStore.getState()
  const { canvas } = drawing
  if (!canvas || drawing.isRestoring || video.videoElement !== frame.video
    || (frame.video.dataset.source ?? frame.video.currentSrc) !== frame.source) return false
  const editIndex = editing ? canvas.getObjects().indexOf(editing.object) : -1
  if (editing && (editIndex < 0 || !drawing.annotations.some(a => a.id === editing.id && a.object === editing.object))) return false
  const startTime = editing?.startTime ?? frame.time
  const id = editing?.id ?? `tactical-play-${crypto.randomUUID()}`
  const object = buildTacticsGraphic({ play, output, width: frame.width, height: frame.height }, still)
  const annotation: Annotation = {
    ...editing,
    id,
    object,
    startTime,
    endTime: lastTimeInFrame(frameIndexAt(startTime, video.fps), video.fps),
    layer: editing?.layer ?? drawing.activeLayerId,
    name: play.name.trim() || 'Tactical play',
    toolType: 'tactical-play',
    drawIn: play.duration,
  }

  drawing.saveState()
  useToolStore.getState().setCurrentTool('select')
  if (editing) {
    Object.assign(object, { replayAnnotationId: id })
    canvas.discardActiveObject()
    canvas.remove(editing.object)
    canvas.insertAt(object, editIndex, false)
    drawing.updateAnnotation(id, annotation)
  } else {
    drawing.addAnnotation(annotation, { history: false })
  }
  drawing.syncFrames([startTime], { createFreeze: true })
  const updated = useDrawingStore.getState().annotations
  const freeze = findFreezeCarrierAt(updated, startTime, video.fps)
  if (freeze && !freeze.freezeAuto) {
    const { hold } = sequenceFrame(sequenceDrawings(updated, startTime, video.fps))
    if ((freeze.freezeDuration ?? 0) < hold) drawing.updateAnnotation(freeze.id, { freezeDuration: hold })
  }
  drawing.selectAnnotation(id)
  video.setPendingPreview(startTime)
  return true
}
