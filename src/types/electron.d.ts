import type { MediaWaveformResult, PlaybackProxyResult } from './mediaPreview'
import type { FeedbackFolderResult, FeedbackSummaryRequest, FeedbackSummaryResult } from './feedback'
import type { SeasonReelProgress, SeasonReelRequest, SeasonReelResult } from './seasonExport'
import type {
  VideoProbe,
  ClipEncodeStartOptions,
  ClipEncodeStartResult,
  ClipEncodeAddOverlayResult,
  ClipEncodeRunOptions,
  ClipEncodeProgressEvent,
  ReelAssembleOptions,
  ReelAssembleResult,
  ReelProgressEvent,
  ReelStartOptions,
  ReelStartResult,
  ClipExportResult,
} from './clip'

export interface ExportOptions {
  inputPath: string
  outputPath: string
  startTime?: number
  endTime?: number
  quality: 'high' | 'medium' | 'low'
  fps: number
  format: 'mp4' | 'gif'
}

export interface ExportProgress {
  percent: number
  frame?: number
  fps?: number
  time?: string
}

export interface ExportResult {
  success: boolean
  error?: string
}

export interface RegisterVideoResult {
  success: boolean
  error?: string
}

export interface FileResult {
  success: boolean
  content?: string
  error?: string
}

export interface LaserPosition {
  x: number
  y: number
  visible: boolean
}

export type UpdateCheckStatus = 'up-to-date' | 'available' | 'unsupported' | 'error'

export interface UpdateCheckResult {
  status: UpdateCheckStatus
  version?: string
  message?: string
}

export interface ExportFolderInfo {
  path: string
  isDefault: boolean
  /** False when main could not authorize any folder (even Downloads): the user has to pick one. */
  usable: boolean
}

export interface UpdateDownloadedInfo {
  version: string
  releaseNotes?: string
}

export interface ElectronAPI {
  preGame: import('./preGameConnection').PreGameConnectionApi
  openPreGameFile: () => Promise<import('./preGame').PreGameSnapshot | null>
  // File dialogs
  /** Absolute path of a dropped File (replaces File.path, removed in Electron 32). */
  getPathForFile: (file: File) => string | null
  openFile: () => Promise<string | null>
  saveFile: (defaultName: string) => Promise<string | null>

  // FFmpeg export
  getFFmpegVersion: () => Promise<string | null>
  exportVideo: (options: ExportOptions) => Promise<ExportResult>
  resolveVideoPath: (videoUrl: string) => Promise<string>
  /**
   * Authorize a video file for the local-video:// protocol. Must succeed before
   * a `local-video://<encodeURIComponent(path)>` URL will load: required for
   * drag-and-drop, recent files, and a project's stored videoPath. Paths coming
   * from openFile()/the File menu are registered by the main process already.
   */
  registerVideo: (filePath: string) => Promise<RegisterVideoResult>

  // Multi-clip export (see docs/CLIPS_PLAN.md)
  /** Width/height/fps/duration/audio of a registered video path. */
  probeVideo: (filePath: string) => Promise<VideoProbe | { error: string }>
  /** Asks the OS for microphone access (macOS prompt); true when granted or not needed. */
  requestMicrophone: () => Promise<boolean>
  /** The export folder setting (Downloads by default); main authorizes it for export writes. */
  getExportFolder: () => Promise<ExportFolderInfo>
  /** Folder picker starting at the export folder; saves and authorizes the pick. Null when cancelled. */
  chooseExportFolder: () => Promise<ExportFolderInfo | null>
  resetExportFolder: () => Promise<ExportFolderInfo>
  /** Fires whenever the export folder changes (File menu or a dialog's Change…). Returns an unsubscribe function. */
  onExportFolderChanged: (callback: (info: ExportFolderInfo) => void) => () => void
  clipEncodeStart: (options: ClipEncodeStartOptions) => Promise<ClipEncodeStartResult>
  /** Adds one drawing-layer PNG to the job; resolves with its 0-based slot index. */
  /** One drawing-layer frame as raw RGBA (width*height*4 bytes); the main process encodes it to PNG. */
  clipEncodeAddOverlay: (jobId: string, rgba: Uint8Array) => Promise<ClipEncodeAddOverlayResult>
  /** Builds the ffmpeg filter graph from the given spans/magnifiers and runs the job to completion. */
  clipEncodeRun: (jobId: string, payload: ClipEncodeRunOptions) => Promise<ClipExportResult>
  clipEncodeCancel: (jobId: string) => Promise<void>
  /** Real-time percent (0-100) while an encode job runs; jobId lets a caller ignore events for other jobs. */
  onClipEncodeProgress: (callback: (progress: ClipEncodeProgressEvent) => void) => (() => void) | void
  removeClipEncodeProgressListener: () => void

  // Highlight reel (see docs/REEL_PLAN.md)
  /** Starts a reel for an authorized export destination or a temporary preview. */
  reelStart: (options: ReelStartOptions) => Promise<ReelStartResult>
  /** Joins the reel's finished parts, in start order, into the MP4 with the given chapters. */
  reelAssemble: (reelId: string, payload: ReelAssembleOptions) => Promise<ReelAssembleResult>
  reelCancel: (reelId: string) => Promise<void>
  reelReleasePreview: (reelId: string) => Promise<void>
  /** Percent (0-100) of the join step. */
  onReelProgress: (callback: (progress: ReelProgressEvent) => void) => void
  removeReelProgressListener: () => void
  /** Reveals an exported file (inside an authorized export folder) in the file manager. */
  showExportedFile: (filePath: string) => Promise<boolean>
  createFeedbackFolder: (folder: string) => Promise<FeedbackFolderResult>
  exportFeedbackSummary: (request: FeedbackSummaryRequest) => Promise<FeedbackSummaryResult>
  cancelFeedbackSummary: (jobId: string) => Promise<void>
  beginProduction: () => Promise<string>
  productionPart: (id: string) => Promise<string>
  releaseProduction: (id: string, keep?: boolean) => Promise<void>
  exportSeasonReel: (request: SeasonReelRequest) => Promise<SeasonReelResult>
  cancelSeasonReel: (id: string) => Promise<void>
  onSeasonReelProgress: (callback: (progress: SeasonReelProgress) => void) => () => void

  // Project save/load
  getSourceWaveform: (file: string, id: string) => Promise<MediaWaveformResult>
  createPlaybackProxy: (file: string, id: string) => Promise<PlaybackProxyResult>
  cancelMediaPreview: (id: string) => Promise<void>
  releasePlaybackProxy: (id: string) => Promise<void>
  seasonProjects: (action: 'list' | 'recent' | 'add' | 'remove', file?: string) => Promise<string[]>
  seasonGame: (id: string, locate?: boolean) => Promise<{json: string, source: string, projectPath: string} | null>
  reconnectSeasonProject: (id: string, clipIds: string[]) => Promise<string | null>
  recentProjects: () => Promise<string[]>
  projectHistory: (file: string, remove?: boolean) => Promise<string | null>
  openRecentProject: (file: string) => Promise<boolean>
  previousProject: (file: string) => Promise<string | null>
  collectProject: (source: string, content: string) => Promise<string | null>
  locateVideo: (file: string | null, stored: string, duration?: number) => Promise<string | null>
  onProjectAction: (callback: (action: 'previous' | 'collect') => void) => () => void
  saveProject: (defaultName: string) => Promise<string | null>
  loadProject: () => Promise<string | null>
  writeFile: (filePath: string, content: string) => Promise<ExportResult>
  readFile: (filePath: string) => Promise<FileResult>

  // Recovery draft and native window lifecycle
  readRecoveryDraft: () => Promise<string | null>
  writeRecoveryDraft: (content: string) => Promise<void>
  discardRecoveryDraft: () => Promise<void>
  setProjectDirty: (dirty: boolean) => void
  onProjectCloseRequested: (callback: (requestId: number) => void) => () => void
  respondToProjectClose: (requestId: number, allowed: boolean) => void

  // Audience view
  openAudienceView: () => Promise<void>
  closeAudienceView: () => Promise<void>
  sendFrameToAudience: (frameData: string) => void
  sendLaserPosition: (pos: LaserPosition) => void
  onAudienceFrame: (callback: (frameData: string) => void) => void
  onAudienceLaser: (callback: (pos: LaserPosition) => void) => void
  onAudienceClosed: (callback: () => void) => void
  onAudienceReady: (callback: () => void) => void
  removeAudienceFrameListener: () => void
  removeAudienceLaserListener: () => void
  removeAudienceClosedListener: () => void
  removeAudienceReadyListener: () => void

  // Event listeners
  onFileOpened: (callback: (filePath: string) => void) => void
  onExportClip: (callback: () => void) => void
  showUserGuide: () => void
  onShowShortcuts: (callback: () => void) => void
  onExportProgress: (callback: (progress: ExportProgress) => void) => void
  onSaveProject: (callback: () => void) => void
  onLoadProject: (callback: () => void) => void

  // Remove listeners
  removeFileOpenedListener: () => void
  removeExportClipListener: () => void
  removeShowShortcutsListener: () => void
  removeExportProgressListener: () => void
  removeSaveProjectListener: () => void
  removeLoadProjectListener: () => void

  // Auto-update (see electron/updater.ts)
  onUpdateDownloaded: (callback: (info: UpdateDownloadedInfo) => void) => void
  removeUpdateDownloadedListener: () => void
  /** Quits and installs the already-downloaded update. Only meaningful after onUpdateDownloaded has fired. */
  installUpdate: () => void
  /** User-initiated check (e.g. a future in-app "Check for Updates" affordance); mirrors the Help menu item. */
  checkForUpdates: () => Promise<UpdateCheckResult>
}

declare global {
  interface Window {
    electronAPI: ElectronAPI
  }
}

export {}
