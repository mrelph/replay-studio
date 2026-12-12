import { afterEach, describe, expect, it, vi } from 'vitest'
import { queuedFeedback, runFeedbackBatch, type FeedbackPackage, type FeedbackReelContext } from './feedbackBatch'
import type { RenderReelOptions } from './reelRenderer'

const packages = ['Alex', 'Parker'].map<FeedbackPackage>((name) => ({
  key: name, name, baseName: name,
  plan: { parts: [], chapters: [], clipCount: 0, frameCount: 0, duration: 0 },
  comments: `Private to ${name}`, objectives: `Goal for ${name}`, summaryClips: [],
}))
const context: FeedbackReelContext = {
  sourcePath: '/source.mp4', quality: 'high', annotations: [],
  probe: { width: 640, height: 480, duration: 60, fps: 30, hasAudio: false },
}
const renderSuccess = { success: true, keptClips: {} }
const options = () => ({ packages, context, folder: '/output', includePdf: true, previous: queuedFeedback(packages), onUpdate: vi.fn() })

afterEach(() => vi.unstubAllGlobals())

describe('feedback batch', () => {
  it('keeps completed videos, retries the failed PDF alone, and isolates each player’s comments', async () => {
    const cancelFeedbackSummary = vi.fn()
    const exportFeedbackSummary = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: 'Print failed' })
      .mockResolvedValueOnce({ ok: true, path: '/output/Parker.pdf' })
      .mockResolvedValueOnce({ ok: true, path: '/output/Alex.pdf' })
    vi.stubGlobal('electronAPI', { exportFeedbackSummary, cancelFeedbackSummary })
    const render = vi.fn<(opts: RenderReelOptions) => Promise<typeof renderSuccess>>().mockResolvedValue(renderSuccess)
    const signal = new AbortController().signal
    const first = await runFeedbackBatch({ ...options(), signal }, render)
    expect(first).toMatchObject([
      { stage: 'failed', videoPath: '/output/Alex.mp4', error: 'Print failed' },
      { stage: 'saved', videoPath: '/output/Parker.mp4', pdfPath: '/output/Parker.pdf' },
    ])
    const retried = await runFeedbackBatch({ ...options(), signal, previous: first }, render)
    expect(retried.map(({ stage }) => stage)).toEqual(['saved', 'saved'])
    expect(render).toHaveBeenCalledTimes(2)
    expect(exportFeedbackSummary.mock.calls.map(([request]) => [request.playerName, request.comments, request.objectives])).toEqual([
      ['Alex', 'Private to Alex', 'Goal for Alex'], ['Parker', 'Private to Parker', 'Goal for Parker'], ['Alex', 'Private to Alex', 'Goal for Alex'],
    ])
  })

  it('cancels the active PDF, retains its video, and leaves remaining work queued', async () => {
    const controller = new AbortController()
    const cancelFeedbackSummary = vi.fn().mockResolvedValue(undefined)
    const exportFeedbackSummary = vi.fn(async () => {
      controller.abort()
      return { ok: false, error: 'Cancelled' }
    })
    vi.stubGlobal('electronAPI', { exportFeedbackSummary, cancelFeedbackSummary })
    const render = vi.fn<(opts: RenderReelOptions) => Promise<typeof renderSuccess>>().mockResolvedValue(renderSuccess)
    const entries = await runFeedbackBatch({ ...options(), signal: controller.signal }, render)
    expect(entries).toMatchObject([{ stage: 'cancelled', videoPath: '/output/Alex.mp4' }, { stage: 'queued' }])
    expect(cancelFeedbackSummary).toHaveBeenCalledTimes(1)
    expect(cancelFeedbackSummary).toHaveBeenCalledWith(expect.any(String))
    expect(render).toHaveBeenCalledTimes(1)
  })
})
