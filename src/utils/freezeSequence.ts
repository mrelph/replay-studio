import type { Annotation } from '@/stores/drawingStore'
import { MAX_RECORDED_HOLD_SECONDS } from '@/utils/freezeFrame'
import { frameIndexAt } from '@/utils/frames'

export const NO_DRAW_STEP_SECONDS = 0.15
export const READ_TIME_SECONDS = 1.0
export const MAX_SEQUENCE_PAUSE = 10

export interface SequenceItem {
  id: string
  drawIn?: number
  fadeIn?: number
  sequenceOrder?: number
  sequencePause?: number
}

export interface FrameSequence {
  delays: Map<string, number>
  end: number
  hold: number
}

const positiveSeconds = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

export function sequencePauseSeconds(value: number | undefined): number {
  return Math.min(MAX_SEQUENCE_PAUSE, positiveSeconds(value))
}

export function sequenceStepSeconds(item: SequenceItem): number {
  return positiveSeconds(item.drawIn) || Math.max(NO_DRAW_STEP_SECONDS, positiveSeconds(item.fadeIn))
}

function orderOf({ sequenceOrder }: SequenceItem): number {
  return typeof sequenceOrder === 'number' && Number.isSafeInteger(sequenceOrder) && sequenceOrder >= 0 ? sequenceOrder : Infinity
}

export function orderSequence<T extends SequenceItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => orderOf(a) - orderOf(b))
}

export function sequenceDrawings(annotations: Annotation[], time: number, fps: number): Annotation[] {
  const frame = frameIndexAt(time, fps)
  return annotations.filter((annotation) => annotation.toolType !== 'freeze' && frameIndexAt(annotation.startTime, fps) === frame)
}

/** Unordered drawings follow explicitly ordered steps in their original creation order. */
export function sequenceFrame(items: readonly SequenceItem[]): FrameSequence {
  const delays = new Map<string, number>()
  if (items.length === 0) return { delays, end: 0, hold: 0 }
  let end = 0
  for (const item of orderSequence(items)) {
    delays.set(item.id, end)
    end += sequenceStepSeconds(item) + sequencePauseSeconds(item.sequencePause)
  }
  const hold = Math.round((end + READ_TIME_SECONDS) * 10 + 1e-9) / 10
  return { delays, end, hold: Math.min(hold, MAX_RECORDED_HOLD_SECONDS) }
}
