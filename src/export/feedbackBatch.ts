import type { FeedbackSummaryClip } from '@/types/feedback'
import type { ReelPlan } from './reelPlan'
import { renderReel, type RenderReelOptions } from './reelRenderer'

export interface FeedbackPackage {
  key: string
  name: string
  baseName: string
  plan: ReelPlan
  comments: string
  objectives: string
  summaryClips: FeedbackSummaryClip[]
}

export interface FeedbackExportEntry {
  key: string
  name: string
  stage: 'queued' | 'video' | 'pdf' | 'saved' | 'failed' | 'cancelled'
  percent: number
  videoPath?: string
  pdfPath?: string
  error?: string
}

type ReelRequest = Extract<RenderReelOptions, { outputPath: string }>
export type FeedbackReelContext = Omit<ReelRequest, 'plan' | 'outputPath' | 'keptClipPaths' | 'onProgress' | 'signal'>

interface FeedbackBatchOptions {
  packages: FeedbackPackage[]
  folder: string
  includePdf: boolean
  context: FeedbackReelContext
  previous: FeedbackExportEntry[]
  onUpdate: (entries: FeedbackExportEntry[]) => void
  signal: AbortSignal
}

export function queuedFeedback(packages: FeedbackPackage[]): FeedbackExportEntry[] {
  return packages.map(({ key, name }) => ({ key, name, stage: 'queued', percent: 0 }))
}

/** Serializes reel rendering so only one job owns the clip/reel progress channels at a time. */
export async function runFeedbackBatch({
  packages, folder, includePdf, context, previous, onUpdate, signal,
}: FeedbackBatchOptions, render = renderReel) {
  const entries = [...previous]
  for (const [index, item] of packages.entries()) {
    if (signal.aborted) break
    if (entries[index].stage === 'saved') continue
    const update = (patch: Partial<FeedbackExportEntry>) => {
      entries[index] = { ...entries[index], ...patch }
      onUpdate([...entries])
    }

    try {
      let { videoPath, pdfPath } = entries[index]
      if (!videoPath) {
        const outputPath = `${folder}/${item.baseName}.mp4`
        update({ stage: 'video', percent: 0, error: undefined })
        const result = await render({
          ...context, plan: item.plan, outputPath, keptClipPaths: null, signal,
          onProgress: ({ percent }) => update({ percent: Math.round(percent * (includePdf ? 0.9 : 1)) }),
        })
        if (!result.success) throw new Error(result.error || 'Could not export the video')
        videoPath = outputPath
        update({ videoPath })
      }

      if (includePdf && !pdfPath) {
        signal.throwIfAborted()
        update({ stage: 'pdf', percent: 90, error: undefined })
        const jobId = crypto.randomUUID()
        const cancel = () => void window.electronAPI.cancelFeedbackSummary(jobId).catch(() => {})
        signal.addEventListener('abort', cancel, { once: true })
        try {
          const result = await window.electronAPI.exportFeedbackSummary({
            jobId, videoPath, playerName: item.name, comments: item.comments, objectives: item.objectives,
            clips: item.summaryClips,
          })
          if (!result.ok) throw new Error(result.error)
          pdfPath = result.path
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      }
      update({ stage: 'saved', percent: 100, pdfPath, error: undefined })
    } catch (error) {
      update(signal.aborted
        ? { stage: 'cancelled', error: undefined }
        : { stage: 'failed', error: error instanceof Error ? error.message : 'Export failed' })
    }
  }
  return entries
}
