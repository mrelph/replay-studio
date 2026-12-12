import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { findFreezeCarrierAt } from '@/utils/freezeFrame'
import { sequenceDrawings, sequenceFrame } from '@/utils/freezeSequence'
import { frameIndexAt } from '@/utils/frames'

export function staggerFrameTime(annotations: Annotation[], selectedId: string | null, currentTime: number): number {
  return annotations.find((annotation) => annotation.id === selectedId)?.startTime ?? currentTime
}

/** Apply the existing drawn-order sequence on the selected frame, fitting a hold if necessary. */
export function staggerSelectedFrame(): boolean {
  const { annotations, selectedAnnotationId, isRestoring, saveState, syncFrames, updateAnnotation } = useDrawingStore.getState()
  const { currentTime, fps, setPendingPreview } = useVideoStore.getState()
  const time = staggerFrameTime(annotations, selectedAnnotationId, currentTime)
  const drawings = sequenceDrawings(annotations, time, fps)
  if (isRestoring || drawings.length < 2) return false

  const carrier = findFreezeCarrierAt(annotations, time, fps)
  const { delays, end } = sequenceFrame(drawings)
  if (!carrier) {
    saveState()
    syncFrames([time], { createFreeze: true })
  } else if ((carrier.freezeDuration ?? 0) < end && !carrier.freezeAuto) {
    updateAnnotation(carrier.id, { freezeAuto: true }, { history: true })
  } else if (drawings.some((drawing) => drawing.revealDelay !== delays.get(drawing.id))) {
    saveState()
    syncFrames([time])
  }
  if (frameIndexAt(time, fps) === frameIndexAt(currentTime, fps)) setPendingPreview(time)
  return true
}
