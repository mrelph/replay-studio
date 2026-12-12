// Shared contracts for clips and multi-clip export. See docs/CLIPS_PLAN.md.
// Changing these requires updating the store, the export engine, the main
// process encoder and the project serializer together.

/** A named range of the source video that exports as its own file. */
export interface Clip {
  id: string
  name: string
  /** Source-video seconds, inclusive. */
  start: number
  /** Source-video seconds, exclusive. Always > start. */
  end: number
  /** CSS color used for the timeline bar and list swatch. */
  color: string
  /** Normalized via src/utils/clipTags.ts: trimmed, whitespace-collapsed, <=24 chars, case-insensitive deduped, <=12 tags. */
  tags: string[]
  /** Free-form notes, capped at 2000 chars (src/utils/clipTags.ts). */
  notes: string
}

/**
 * One stretch of an exported file's timeline, in output order.
 * `play` copies source time [srcStart, srcEnd); `hold` repeats the frame at
 * srcTime for `duration` seconds (a freeze-frame annotation), with silence.
 */
export type OutputSegment =
  | { kind: 'play'; srcStart: number; srcEnd: number; speed?: number; grid?: SpeedGrid }
  | { kind: 'hold'; srcTime: number; duration: number }

/**
 * Set on the pieces of a constant-speed step that freezes split apart. Output
 * frame f of the piece shows the source frame
 * `floor((f * sourceFrames + phase) / frames)` past its srcStart, so every
 * piece keeps the cadence of the whole step instead of restarting its own.
 * Without it, sourceFrames and frames are the piece's own and phase is 0.
 */
export interface SpeedGrid {
  sourceFrames: number
  frames: number
  phase: number
}

/** Result of probing the source video in the main process. */
export interface VideoProbe {
  width: number
  height: number
  /** Average frame rate (e.g. 29.97, 59.94). */
  fps: number
  duration: number
  hasAudio: boolean
}

export type ClipExportQuality = 'high' | 'medium' | 'low'
export type ClipExportFormat = 'mp4' | 'gif'

/**
 * Starts an ffmpeg-driven encode job for one clip: ffmpeg decodes
 * `sourcePath` directly (accurate input seek near the clip start) and builds
 * the base output timeline from `segments` (unchanged from the previous
 * design: `play` copies source time, `hold` freezes a frame). No frames are
 * streamed from the renderer any more — the renderer instead renders a
 * transparent drawing-layer overlay as PNGs (`clipEncodeAddOverlay`) and
 * describes how they, plus any magnifier ops, map onto the output timeline
 * (`clipEncodeRun`).
 */
export interface ClipEncodeStartOptions {
  camera?: import('../utils/camera').CameraKey[]
  /** Absolute path; must be inside the export folder setting (authorized by main). */
  outputPath: string
  /** Absolute path of the source video (resolveVideoPath of the loaded src). */
  sourcePath: string
  width: number
  height: number
  fps: number
  /** Total output frame count; also the frame the video stream is capped to. */
  frameCount: number
  quality: ClipExportQuality
  /** Defaults to MP4 for clip/reel exports. GIF callers must use fps <= 15. */
  format?: ClipExportFormat
  segments: OutputSegment[]
  /**
   * Makes this job one part of a highlight reel (see docs/REEL_PLAN.md).
   * With `keep: false` the main process ignores `outputPath` and writes the
   * part into the reel's temp dir; with `keep: true` the part is a normal
   * export at `outputPath` that the reel also uses.
   */
  reel?: ClipEncodeReelPart
  /** Voice clips mixed over the audio (MP4 only); see src/export/voiceMix.ts. */
  voice?: VoiceMix
  /** Game audio gain, independently of the narration mix. */
  gameGain?: number
  /** Gives the output an audio stream (silence where there is none), so every part of a voiced reel has one. */
  forceAudio?: boolean
}

/** `duration` seconds of recordings[recording] from `offset`, placed at `outStart` on the output timeline. `exact`: a take's run, cut and placed to the sample. */
export interface VoiceTrack { recording: number; offset: number; outStart: number; duration: number; exact: boolean }
/** Base audio is multiplied by `duckGain` inside `duckWindows` (output seconds). */
export interface VoiceMix { recordings: Uint8Array[]; tracks: VoiceTrack[]; duckWindows: { start: number; end: number }[]; duckGain: number; narrationGain?: number }

export interface ClipEncodeReelPart {
  reelId: string
  keep: boolean
}

export type ClipEncodeStartResult =
  | { ok: true; jobId: string }
  | { ok: false; error: string }

/** Result of adding one overlay PNG to a job; `index` is its 0-based slot. */
export type ClipEncodeAddOverlayResult =
  | { ok: true; index: number }
  | { ok: false; error: string }

/**
 * Maps a contiguous run of output frames (`[frameStart, frameStart +
 * frameCount)`) onto one overlay PNG, added earlier via
 * `clipEncodeAddOverlay` and referenced here by its returned `index`. Spans
 * must be contiguous and cover exactly `[0, frameCount)` with no gaps or
 * overlaps.
 */
export interface OverlaySpan {
  overlayIndex: number
  frameStart: number
  frameCount: number
}

/** An axis-aligned pixel rectangle in the source video's native resolution. */
export interface MagnifierSourceRect {
  x: number
  y: number
  width: number
  height: number
}

/** A circle in the output video's native (pre-quality-scale) pixel space. */
export interface MagnifierDestCircle {
  centerX: number
  centerY: number
  radius: number
}

/** An output-time window (seconds) during which a magnifier op is enabled. */
export interface MagnifierEnableWindow {
  start: number
  end: number
}

/**
 * One magnifier annotation's live-video zoom, expressed entirely in output
 * space: crop `sourceRect` out of the (already time-mapped) base video,
 * scale it up, mask it to a circle, and overlay it at `destCircle` during
 * `enable` (output-time seconds; a magnifier spanning a hold is enabled for
 * that hold's whole duration). The drawing-layer PNG for the same magnifier
 * renders only its ring/border (see docs/CLIPS_PLAN.md); the live-sampled
 * fill is composited by ffmpeg from this op.
 */
export interface MagnifierOp {
  sourceRect: MagnifierSourceRect
  destCircle: MagnifierDestCircle
  enable: MagnifierEnableWindow[]
}

/** Payload for `clipEncodeRun`: how the drawing-layer overlays and magnifier ops map onto the output timeline. */
export interface ClipEncodeRunOptions {
  spans: OverlaySpan[]
  magnifiers: MagnifierOp[]
}

export interface ClipEncodeProgressEvent {
  jobId: string
  /** 0-100. */
  percent: number
}

export interface ClipExportResult {
  success: boolean
  error?: string
}

// ---------------------------------------------------------------------------
// Highlight reel (docs/REEL_PLAN.md): parts are ordinary clip encode jobs
// started with `reel`, joined in start order by `reelAssemble`.
// ---------------------------------------------------------------------------

export type ReelStartOptions =
  | { /** Absolute path of the reel MP4 in an authorized export folder. */ outputPath: string }
  | { /** Playable temporary MP4 managed by the main process. */ preview: true }

export type ReelStartResult =
  | { ok: true; reelId: string; /** Free bytes on the temp volume, or null if unknown. */ freeBytes: number | null }
  | { ok: false; error: string }

/** One MP4 chapter, in reel output frames. Chapters must tile the whole reel. */
export interface ReelChapter {
  title: string
  startFrame: number
  frameCount: number
}

export interface ReelAssembleOptions {
  chapters: ReelChapter[]
}

export interface ReelAssembleResult extends ClipExportResult {
  previewUrl?: string
}

export interface ReelProgressEvent {
  reelId: string
  /** 0-100, for the join step only. */
  percent: number
}
