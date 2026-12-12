export const FEEDBACK_CLASSIFICATIONS = ['Positive', 'Improvement', 'Teaching'] as const
export type FeedbackClassification = typeof FEEDBACK_CLASSIFICATIONS[number]

export interface FeedbackSummaryClip {
  name: string
  sourceRange: string
  classification: FeedbackClassification | null
  /** Time in the exported MP4, after intro cards and timeline edits. */
  captureTime: number
}

export interface FeedbackSummaryRequest {
  jobId: string
  videoPath: string
  playerName: string
  comments: string
  objectives: string
  clips: FeedbackSummaryClip[]
}

export type FeedbackFolderResult = { ok: true; path: string } | { ok: false; error: string }
export type FeedbackSummaryResult = { ok: true; path: string } | { ok: false; error: string }
