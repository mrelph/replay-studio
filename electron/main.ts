import { createPreGameClient } from './preGameClient'
import { parsePreGameSnapshot } from '../src/utils/preGameSnapshot'
import { ProductionFiles } from './productionFiles'
import { randomUUID } from 'node:crypto'
import { SeasonLibrary } from './seasonLibrary'
import { ProjectFiles, adjacentVideo, collectProject, isProject, replaceFile } from './projectFiles'
import { MediaPreviewJobs } from './mediaPreview'
import { exportFeedbackSummary, validFeedbackSummary } from './feedbackSummary'
import { encodeSeasonReel, validSeasonReelRequest } from './seasonExport'
import type { SeasonReelResult } from '../src/types/seasonExport'
import { sanitizeFilenameComponent } from '../src/export/clipFilename'
import { app, BrowserWindow, ipcMain, dialog, Menu, protocol, screen, shell, systemPreferences, type WebContents } from 'electron'
import { autoUpdater } from 'electron-updater'
import path from 'path'
import fs from 'fs'
import fsp from 'fs/promises'
import { Readable } from 'stream'
import { fileURLToPath, pathToFileURL } from 'url'
import { exportVideo, getFFmpegVersion, getFfmpegBinaryPath, type ExportOptions, type ExportProgress } from './ffmpegExport'
import {
  probeVideo,
  startClipEncodeJob,
  addOverlayToJob,
  runClipEncodeJob,
  cancelClipEncodeJob,
  cancelAllClipEncodeJobs,
} from './clipExport'
import {
  startReelJob,
  reserveReelPart,
  linkReelPartJob,
  completeReelPartJob,
  assembleReelJob,
  cancelReelJob,
  cancelAllReelJobs,
  getReelPreviewPath,
  releaseReelPreview,
} from './reelExport'
import type {
  ClipEncodeStartOptions,
  ClipEncodeStartResult,
  ClipEncodeAddOverlayResult,
  ClipEncodeRunOptions,
  ClipExportResult,
  ReelAssembleOptions,
  ReelAssembleResult,
  ReelStartOptions,
  ReelStartResult,
} from '../src/types/clip'
import type { FeedbackFolderResult, FeedbackSummaryResult } from '../src/types/feedback'
import { UpdaterController, currentUpdateEnv, type AutoUpdaterLike } from './updater'
import { RecoveryDraft } from './recoveryDraft'
import { validateVoiceMix } from './voiceMix'
import {
  loadExportFolder,
  saveExportFolder,
  resetExportFolder,
  type ExportFolderFs,
  type ExportFolderInfo,
  type ExportFolderPaths,
} from './exportFolder'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Dev-only: expose the Chrome DevTools protocol for automated end-to-end runs
// (see REPLAY_E2E_EXPORT_DIR). Never active in a packaged build.
if (!app.isPackaged && process.env.REPLAY_REMOTE_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.REPLAY_REMOTE_DEBUG_PORT)
}

// Register the custom protocol as privileged (must be done before app ready)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-video',
    privileges: {
      // `standard` is required for Chromium's media loader to issue follow-up
      // Range requests; without it large files fail with MEDIA_ERR code 4.
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
      corsEnabled: true
    }
  }
])

const LOCAL_VIDEO_PREFIX = 'local-video://'
// Standard schemes lowercase the host, so the path lives in the URL path
// under a fixed host: `local-video://video/<encodeURIComponent(absPath)>`.
const LOCAL_VIDEO_URL_BASE = `${LOCAL_VIDEO_PREFIX}video/`
const REEL_PREVIEW_URL_BASE = `${LOCAL_VIDEO_PREFIX}reel-preview/`

const VIDEO_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
}

const VIDEO_EXTENSIONS = new Set(Object.keys(VIDEO_MIME_TYPES))

/**
 * Capability sets. The renderer is untrusted: it may only reach a file on disk
 * through a path that the user themselves selected in this session (a dialog,
 * the File menu, or an explicit `video:register` of a real video file).
 * Entries are canonical (realpath'd) absolute paths.
 */
const registeredVideoPaths = new Set<string>()
const dialogApprovedWritePaths = new Set<string>()
const dialogApprovedReadPaths = new Set<string>()
/** The export folder setting (Downloads or one the user picked) as main loaded or set it; writes are authorized under these. */
const authorizedExportFolders = new Set<string>()

/** Extensions clip export is allowed to write: burned-in/clean video, GIF, project + metadata, clips.csv manifest. */
const EXPORT_WRITE_EXTENSIONS = new Set(['mp4', 'gif', 'rsproj', 'json', 'csv'])
const feedbackFolders = new Set<string>()
const feedbackJobs = new Map<string, AbortController>()
const seasonJobs = new Map<string, AbortController>()
const pausedSeasonJobs = new WeakSet<AbortController>()
const seasonEncodes = new Set<Promise<SeasonReelResult>>()
const seasonOutputs = new Set<string>()
const productionFiles = new ProductionFiles(app.getPath('temp'))
let seasonQuitPending = false

/**
 * The single place local-video URLs are decoded. Accepts the current
 * `local-video://video/<encoded path>` form and the pre-standard-scheme
 * `local-video://<encoded path>` form that older saved projects may contain.
 */
function pathFromLocalVideoUrl(videoUrl: string): string | null {
  if (typeof videoUrl !== 'string' || !videoUrl.startsWith(LOCAL_VIDEO_PREFIX)) return null
  const encoded = videoUrl.startsWith(LOCAL_VIDEO_URL_BASE)
    ? videoUrl.slice(LOCAL_VIDEO_URL_BASE.length)
    : videoUrl.slice(LOCAL_VIDEO_PREFIX.length)
  try {
    return decodeURIComponent(encoded)
  } catch {
    return null
  }
}

/** Canonicalize for allowlist comparisons; null when the path does not exist. */
async function canonicalize(filePath: string): Promise<string | null> {
  if (typeof filePath !== 'string' || filePath.length === 0) return null
  if (!path.isAbsolute(filePath)) return null
  try {
    return await fsp.realpath(filePath)
  } catch {
    return null
  }
}

/**
 * Canonical form for a file that may not exist yet (a save target): resolve the
 * containing directory, keep the basename. Used so the path the renderer later
 * passes to `file:write` compares equal to the one the save dialog returned.
 */
async function canonicalizeTarget(filePath: string): Promise<string | null> {
  if (typeof filePath !== 'string' || filePath.length === 0) return null
  if (!path.isAbsolute(filePath)) return null
  const existing = await canonicalize(filePath)
  if (existing) return existing
  const dir = await canonicalize(path.dirname(filePath))
  if (!dir) return null
  return path.join(dir, path.basename(filePath))
}

/**
 * Write authorization for the multi-clip export feature: a target path is
 * allowed if its parent directory canonicalizes to (or under) a folder in
 * authorizedExportFolders (see currentExportFolder()), and its extension is one export
 * actually produces. Canonicalizing the parent with realpath resolves any
 * symlink so a folder can't be used to escape outside itself, and requiring
 * the target to be a direct or nested child (by canonical path prefix)
 * rejects `..`-style traversal the same way.
 */
async function isInsideAuthorizedExportFolder(targetPath: string): Promise<boolean> {
  if (typeof targetPath !== 'string' || targetPath.length === 0) return false
  if (!path.isAbsolute(targetPath)) return false

  const ext = path.extname(targetPath).slice(1).toLowerCase()
  if (!EXPORT_WRITE_EXTENSIONS.has(ext)) return false

  const basename = path.basename(targetPath)
  if (!basename || basename === '.' || basename === '..') return false

  const parentDir = await canonicalize(path.dirname(targetPath))
  if (!parentDir) return false

  // Array.from avoids relying on downlevel Set iteration support.
  return Array.from(authorizedExportFolders).some(
    (folder) => parentDir === folder || parentDir.startsWith(folder + path.sep)
  )
}

/**
 * Gate for `local-video://`. A path is only servable after it has been
 * registered here, and registration requires an existing regular file with a
 * known video extension. Save-dialog paths are canonicalized the same way.
 */
async function registerVideoPath(filePath: string): Promise<{ success: boolean; error?: string }> {
  const real = await canonicalize(filePath)
  if (!real) return { success: false, error: 'Invalid or missing file path' }
  try {
    const stat = await fsp.stat(real)
    if (!stat.isFile()) return { success: false, error: 'Not a regular file' }
  } catch {
    return { success: false, error: 'File not found' }
  }
  if (!VIDEO_EXTENSIONS.has(path.extname(real).toLowerCase())) {
    return { success: false, error: 'Unsupported video file type' }
  }
  registeredVideoPaths.add(real)
  return { success: true }
}

type ByteRange = { start: number; end: number }

/** RFC 7233 single-range parsing. Multi-range requests fall back to a 200. */
function parseRangeHeader(header: string, size: number): ByteRange | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return null

  let start: number
  let end: number
  if (rawStart === '') {
    // Suffix range: the last N bytes.
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Number(rawEnd)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null
    if (start >= size) return 'unsatisfiable'
    if (end >= size) end = size - 1
    if (end < start) return 'unsatisfiable'
  }
  if (size === 0) return 'unsatisfiable'
  return { start, end }
}

function textResponse(status: number, message: string, extraHeaders: Record<string, string> = {}) {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...extraHeaders },
  })
}

/**
 * Serves a registered video file with Range support so `<video>` can seek.
 * `protocol.handle` (Electron >= 25) replaces the deprecated
 * `protocol.registerFileProtocol`; the body is a Node read stream adapted to a
 * web stream, and ranges are honoured explicitly rather than relying on
 * `net.fetch(file://)` range behaviour.
 */
async function handleLocalVideoRequest(request: GlobalRequest): Promise<GlobalResponse> {
  const proxyBase = 'local-video://playback-proxy/'
  const proxy = request.url.startsWith(proxyBase)
  const base = proxy ? proxyBase : REEL_PREVIEW_URL_BASE
  const previewPath = (id: string) => proxy ? mediaJobs.getProxyPath(id) : getReelPreviewPath(id)
  const previewId = request.url.startsWith(base)
    ? request.url.slice(base.length)
    : null
  const requestedPath = previewId === null ? pathFromLocalVideoUrl(request.url) : previewPath(previewId)
  if (previewId !== null && !requestedPath) return textResponse(404, 'Preview not found')
  if (!requestedPath) return textResponse(400, 'Bad local-video request')

  const real = await canonicalize(requestedPath)
  if (!real) return textResponse(404, 'Not found')
  const allowed = previewId === null
    ? registeredVideoPaths.has(real)
    : previewPath(previewId) === requestedPath
  if (!allowed) return textResponse(403, 'Forbidden')

  let size: number
  try {
    const stat = await fsp.stat(real)
    if (!stat.isFile()) return textResponse(403, 'Forbidden')
    size = stat.size
  } catch {
    return textResponse(404, 'Not found')
  }

  const baseHeaders: Record<string, string> = {
    'content-type': VIDEO_MIME_TYPES[path.extname(real).toLowerCase()] || 'video/mp4',
    'accept-ranges': 'bytes',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  }

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: { ...baseHeaders, 'content-length': String(size) } })
  }
  if (request.method !== 'GET') {
    return textResponse(405, 'Method not allowed', { allow: 'GET, HEAD' })
  }

  const rangeHeader = request.headers.get('range')
  if (rangeHeader) {
    const range = parseRangeHeader(rangeHeader, size)
    if (range === 'unsatisfiable') {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, 'content-range': `bytes */${size}` },
      })
    }
    if (range) {
      const stream = fs.createReadStream(real, { start: range.start, end: range.end })
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'content-range': `bytes ${range.start}-${range.end}/${size}`,
          'content-length': String(range.end - range.start + 1),
        },
      })
    }
  }

  const stream = fs.createReadStream(real)
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
    status: 200,
    headers: { ...baseHeaders, 'content-length': String(size) },
  })
}

const rendererFileUrlPrefix = pathToFileURL(path.join(__dirname, '../dist/')).toString()

/** True only for the app's own renderer entry (dev server URL or bundled dist). */
function isAppUrl(url: string): boolean {
  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  if (devServerUrl && url.startsWith(devServerUrl)) return true
  return url.startsWith(rendererFileUrlPrefix)
}

/** Deny in-app navigation away from the app and any new-window/popup request. */
function hardenWebContents(contents: WebContents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault()
    }
  })
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
}

let mainWindow: BrowserWindow | null = null
let audienceWindow: BrowserWindow | null = null
let guideWindow: BrowserWindow | null = null

function showUserGuide() {
  if (guideWindow && !guideWindow.isDestroyed()) {
    if (guideWindow.isMinimized()) guideWindow.restore()
    guideWindow.show()
    guideWindow.focus()
    return
  }
  if (!liveMainWindow()) createWindow()
  const guide = new BrowserWindow({
    width: 960, height: 735, minWidth: 620, minHeight: 460,
    title: 'Replay Studio User Guide', show: false, backgroundColor: '#0b1e2c',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  })
  guideWindow = guide
  hardenWebContents(guide.webContents)
  guide.setMenu(null)
  guide.once('ready-to-show', () => { if (!guide.isDestroyed()) guide.show() })
  guide.on('closed', () => { if (guideWindow === guide) guideWindow = null })
  const dev = process.env.VITE_DEV_SERVER_URL
  if (dev) void guide.loadURL(dev + '?guide=true')
  else void guide.loadFile(path.join(__dirname, '../dist/index.html'), { query: { guide: 'true' } })
}

ipcMain.on('help:guide', event => {
  if (isFromProjectEditor(event)) showUserGuide()
})
const projects = new ProjectFiles(app.getPath('userData'))
const mediaJobs = new MediaPreviewJobs(app.getPath('temp'))
const recoveryDraft = new RecoveryDraft(app.getPath('userData'))

let projectDirty = false
let nextProjectCloseId = 0
let pendingProjectClose: { id: number; resume: () => void } | null = null

/** Returns true when the requested action must wait for the editor's decision. */
function deferDirtyProjectAction(resume: () => void): boolean {
  const window = liveMainWindow()
  if (!window || window.webContents.isCrashed()) return false
  // A save can mark the project clean before the editor responds to this request.
  if (pendingProjectClose) return true
  if (!projectDirty) return false

  const id = ++nextProjectCloseId
  pendingProjectClose = { id, resume }
  window.webContents.send('project:closeRequested', id)
  return true
}

function resetProjectClose() {
  projectDirty = false
  pendingProjectClose = null
}

// Let the user pause active encodes before closing or reloading the renderer.
let abandoningQueue = false
function keepExporting() {
  const window = liveMainWindow()
  if (!window || window.webContents.isCrashed() || abandoningQueue || !productionFiles.active) return false
  const answer = dialog.showMessageBoxSync(window, {
    type: 'warning', buttons: ['Keep exporting', 'Pause exports'],
    defaultId: 0, cancelId: 0, message: 'Season exports are still running.',
    detail: 'Unfinished MP4 exports will be available to resume when you return. Temporary previews end when you leave.',
  })
  if (answer === 0) return true
  abandoningQueue = true
  seasonJobs.forEach((job) => pausedSeasonJobs.add(job))
  return false
}

function reloadMainWindow(ignoreCache: boolean) {
  const window = liveMainWindow()
  if (!window) return
  const reload = () => {
    if (keepExporting()) return
    if (ignoreCache) window.webContents.reloadIgnoringCache()
    else window.webContents.reload()
  }
  if (!deferDirtyProjectAction(reload)) reload()
}

// Auto-update (see electron/updater.ts). The autoUpdater singleton from
// electron-updater satisfies AutoUpdaterLike structurally; the cast avoids
// electron-updater's types leaking into updater.ts, which is written to stay
// testable outside Electron.
const updaterController = new UpdaterController(autoUpdater as unknown as AutoUpdaterLike, currentUpdateEnv())

function createAudienceWindow() {
  if (audienceWindow) {
    audienceWindow.focus()
    return
  }

  const preloadPath = path.join(__dirname, 'preload.cjs')
  const displays = screen.getAllDisplays()
  const primaryDisplay = screen.getPrimaryDisplay()

  // Use secondary display if available, otherwise primary
  const targetDisplay = displays.length > 1
    ? displays.find(d => d.id !== primaryDisplay.id) || primaryDisplay
    : primaryDisplay

  const { x, y, width, height } = targetDisplay.bounds

  audienceWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    fullscreen: true,
    frame: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      // preload.cjs only requires 'electron' (contextBridge/ipcRenderer), which
      // is available to sandboxed preloads.
      sandbox: true,
      webviewTag: false,
    },
  })

  hardenWebContents(audienceWindow.webContents)

  // Load the same app with ?audience=true query parameter
  if (process.env.VITE_DEV_SERVER_URL) {
    audienceWindow.loadURL(`${process.env.VITE_DEV_SERVER_URL}?audience=true`)
  } else {
    audienceWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { audience: 'true' }
    })
  }

  audienceWindow.webContents.on('did-finish-load', () => {
    mainWindow?.webContents.send('audience-ready')
  })

  audienceWindow.on('closed', () => {
    audienceWindow = null
    mainWindow?.webContents.send('audience-closed')
  })
}

function createWindow() {
  const preloadPath = path.join(__dirname, 'preload.cjs')

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    // Window/taskbar icon on Linux and Windows (installers use build/icon.*).
    // public/ is copied into dist/ by Vite for packaged builds.
    icon: path.join(__dirname, app.isPackaged ? '../dist/icon.png' : '../public/icon.png'),
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      // preload.cjs only requires 'electron' (contextBridge/ipcRenderer), which
      // is available to sandboxed preloads.
      sandbox: true,
      webviewTag: false,
    },
    backgroundColor: '#111827',
    titleBarStyle: 'default',
    show: false,
  })

  hardenWebContents(mainWindow.webContents)

  const window = mainWindow
  const owner = window.webContents.id
  const stopPreviews = () => {
    abandoningQueue = false
    void mediaJobs.cancelOwner(owner)
    seasonJobs.forEach(job => job.abort())
    void productionFiles.clear(file => registeredVideoPaths.delete(file)).catch(console.warn)
  }
  window.webContents.on('render-process-gone', stopPreviews)
  window.webContents.on('did-navigate', stopPreviews)
  window.on('closed', stopPreviews)
  window.on('close', (event) => {
    if (deferDirtyProjectAction(() => window.close()) || keepExporting()) event.preventDefault()
  })
  window.webContents.on('did-navigate', resetProjectClose)
  window.webContents.on('render-process-gone', resetProjectClose)

  // Build the menu
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Video...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const result = await dialog.showOpenDialog(mainWindow!, {
              properties: ['openFile'],
              filters: [
                { name: 'Video Files', extensions: ['mp4', 'avi', 'mov', 'mkv', 'webm'] },
                { name: 'All Files', extensions: ['*'] },
              ],
            })
            if (!result.canceled && result.filePaths.length > 0) {
              // The user picked it, so it is allowed to be served over local-video://
              await registerVideoPath(result.filePaths[0])
              mainWindow?.webContents.send('file-opened', result.filePaths[0])
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Export Clip...',
          accelerator: 'CmdOrCtrl+E',
          click: () => {
            mainWindow?.webContents.send('export-clip')
          },
        },
        {
          label: 'Export Folder…',
          click: () => {
            void runExportFolderMenuAction(chooseExportFolder)
          },
        },
        {
          label: 'Reset Export Folder to Downloads',
          click: () => {
            void runExportFolderMenuAction(resetExportFolderSetting)
          },
        },
        { type: 'separator' },
        {
          label: 'Save Project...',
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            mainWindow?.webContents.send('save-project')
          },
        },
        {
          label: 'Load Project...',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => {
            mainWindow?.webContents.send('load-project')
          },
        },
        { type: 'separator' },
        { label: 'Open Previous Version…', click: () => mainWindow?.webContents.send('project:action', 'previous') },
        { label: 'Collect Project and Video…', click: () => mainWindow?.webContents.send('project:action', 'collect') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => reloadMainWindow(false) },
        { label: 'Force Reload', accelerator: 'CmdOrCtrl+Shift+R', click: () => reloadMainWindow(true) },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        // Audience View menu item removed: the feature is hidden for now.
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'User Guide',
          accelerator: 'F1',
          click: showUserGuide,
        },
        {
          label: 'Keyboard Shortcuts',
          accelerator: 'CmdOrCtrl+/',
          click: () => {
            mainWindow?.webContents.send('show-shortcuts')
          },
        },
        {
          label: 'About Replay Studio',
          click: () => {
            dialog.showMessageBox(mainWindow!, {
              type: 'info',
              title: 'About Replay Studio',
              message: 'Replay Studio',
              detail: `Version ${app.getVersion()}\n\nVideo markup and coaching clips.`,
            })
          },
        },
        { type: 'separator' },
        {
          label: 'Check for Updates…',
          click: () => {
            void checkForUpdatesFromMenu()
          },
        },
      ],
    },
  ]

  // macOS uses the first item as the application menu. Keep File visible.
  if (process.platform === 'darwin') template.unshift({ role: 'appMenu' })
  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)

  // Load the app
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    resetProjectClose()
    guideWindow?.close()
    if (audienceWindow && !audienceWindow.isDestroyed()) {
      audienceWindow.close()
    }
    void cancelAllClipEncodeJobs()
    void cancelAllReelJobs()
    feedbackJobs.forEach((job) => job.abort())
    seasonJobs.forEach((job) => job.abort())
    seasonOutputs.clear()
    feedbackFolders.clear()
    mainWindow = null
  })
}

// IPC Handlers
ipcMain.handle('dialog:openFile', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ['openFile'],
    filters: [
      { name: 'Video Files', extensions: ['mp4', 'avi', 'mov', 'mkv', 'webm'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (!result.canceled && result.filePaths.length > 0) {
    await registerVideoPath(result.filePaths[0])
    return result.filePaths[0]
  }
  return null
})

ipcMain.handle('dialog:saveFile', async (_, defaultName: string) => {
  const { path: exportFolder } = await currentExportFolder()
  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: path.join(exportFolder, path.basename(typeof defaultName === 'string' ? defaultName : '')),
    filters: [
      { name: 'MP4 Video', extensions: ['mp4'] },
      { name: 'GIF Animation', extensions: ['gif'] },
    ],
  })
  if (!result.canceled && result.filePath) {
    const approved = await canonicalizeTarget(result.filePath)
    if (approved) dialogApprovedWritePaths.add(approved)
    return result.filePath
  }
  return null
})

// Project file handlers
ipcMain.handle('dialog:saveProject', async (_, defaultName: string) => {
  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: defaultName || 'project.rsproj',
    filters: [
      { name: 'Replay Studio Project', extensions: ['rsproj'] },
      { name: 'JSON', extensions: ['json'] },
    ],
  })
  if (!result.canceled && result.filePath) {
    const approved = await canonicalizeTarget(result.filePath)
    if (approved) dialogApprovedWritePaths.add(approved)
    return result.filePath
  }
  return null
})

ipcMain.handle('dialog:loadProject', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ['openFile'],
    filters: [
      { name: 'Replay Studio Project', extensions: ['rsproj', 'json'] },
    ],
  })
  if (!result.canceled && result.filePaths.length > 0) {
    const approved = await canonicalize(result.filePaths[0])
    if (approved) dialogApprovedReadPaths.add(approved)
    return result.filePaths[0]
  }
  return null
})

function isFromProjectEditor(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return isFromMainWindow(event.sender) && event.senderFrame === event.sender.mainFrame
}

let preGame: ReturnType<typeof createPreGameClient> | undefined
function preGameForEditor(event: Electron.IpcMainInvokeEvent) {
  if (!isFromProjectEditor(event)) throw new Error('Only the editor can access PreGame.')
  return preGame ??= createPreGameClient(app.getPath('userData'))
}

ipcMain.handle('pregame:state', event => preGameForEditor(event).getState())
ipcMain.handle('pregame:signIn', (event, email, password) => preGameForEditor(event).signIn(email, password))
ipcMain.handle('pregame:signOut', event => preGameForEditor(event).signOut())
ipcMain.handle('pregame:team', (event, id) => preGameForEditor(event).selectTeam(id))
ipcMain.handle('pregame:games', (event, page) => preGameForEditor(event).listGames(page))
ipcMain.handle('pregame:game', (event, id) => preGameForEditor(event).getGame(id))
ipcMain.handle('pregame:file', async event => {
  if (!isFromProjectEditor(event) || !mainWindow) throw new Error('Only the editor can import games.')
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import PreGame game', properties: ['openFile'], filters: [{ name: 'PreGame export', extensions: ['json'] }],
  })
  if (result.canceled || !result.filePaths.length) return null
  const file = result.filePaths[0]
  const stat = await fsp.stat(file)
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('Choose a PreGame JSON export under 16 MB.')
  let value: unknown
  try { value = JSON.parse(await fsp.readFile(file, 'utf8')) }
  catch { throw new Error('Could not read the PreGame JSON file.') }
  return parsePreGameSnapshot(value)
})

ipcMain.handle('project:readRecoveryDraft', (event) => {
  if (!isFromProjectEditor(event)) throw new Error('Only the editor can read its recovery draft')
  return recoveryDraft.read()
})

ipcMain.handle('project:writeRecoveryDraft', (event, content: unknown) => {
  if (!isFromProjectEditor(event)) throw new Error('Only the editor can write its recovery draft')
  if (typeof content !== 'string') throw new Error('Recovery draft content must be a string')
  return recoveryDraft.write(content)
})

ipcMain.handle('project:discardRecoveryDraft', (event) => {
  if (!isFromProjectEditor(event)) throw new Error('Only the editor can discard its recovery draft')
  return recoveryDraft.discard()
})

ipcMain.on('project:setDirty', (event, dirty: unknown) => {
  if (isFromProjectEditor(event) && typeof dirty === 'boolean') projectDirty = dirty
})

ipcMain.on('project:closeResponse', (event, requestId: unknown, allowed: unknown) => {
  if (!isFromProjectEditor(event) || typeof allowed !== 'boolean') return
  const request = pendingProjectClose
  if (!request || request.id !== requestId) return

  pendingProjectClose = null
  if (allowed) {
    projectDirty = false
    request.resume()
  }
})

// File read/write for projects. Both are capability-gated: the renderer can
// only touch paths the user picked in a dialog during this session, or (for
// write) a path under an authorized export folder.
ipcMain.handle('file:write', async (_, filePath: string, content: string) => {
  const target = await canonicalizeTarget(filePath)
  if (!target) {
    return { success: false, error: 'Write denied: invalid path' }
  }
  const authorized = dialogApprovedWritePaths.has(target) || (await isInsideAuthorizedExportFolder(target))
  if (!authorized) {
    return { success: false, error: 'Write denied: path was not chosen in a save dialog or an authorized export folder' }
  }
  if (typeof content !== 'string') {
    return { success: false, error: 'Write denied: content must be a string' }
  }
  try {
    if (dialogApprovedWritePaths.has(target) && isProject(content)) {
      await projects.save(target, content)
      dialogApprovedReadPaths.add(target)
    } else await replaceFile(target, content)
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Write failed' }
  }
})

ipcMain.handle('file:read', async (_, filePath: string) => {
  const target = await canonicalize(filePath)
  if (!target || !dialogApprovedReadPaths.has(target)) {
    return { success: false, error: 'Read denied: path was not chosen in an open dialog' }
  }
  try {
    const content = await fsp.readFile(target, 'utf-8')
    return { success: true, content }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Read failed' }
  }
})

const seasonLibrary = new SeasonLibrary(app.getPath('userData'))
ipcMain.handle('library:projects', async (event, action: string, file?: string) => {
  if (!isFromProjectEditor(event)) throw new Error('Open the project editor first.')
  if (action === 'remove' && typeof file === 'string') return seasonLibrary.update([], file)
  if (action === 'list') return seasonLibrary.list()
  let paths: string[]
  if (action === 'recent') paths = await projects.recent()
  else if (action === 'add') {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: 'Add games to season library', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Replay Studio projects', extensions: ['rsproj', 'json'] }],
    })
    paths = result.canceled ? [] : result.filePaths
  } else throw new Error('Unknown library action')
  const valid: string[] = []
  for (const candidate of paths) {
    const real = await canonicalize(candidate)
    if (real && isProject(await fsp.readFile(real, 'utf8'))) valid.push(real)
  }
  if (paths.length && !valid.length) throw new Error('No readable Replay Studio projects found.')
  return seasonLibrary.update(valid)
})

ipcMain.handle('library:reconnect', async (event, id: unknown, expectedClips: unknown) => {
  if (!isFromProjectEditor(event) || typeof id !== 'string' || id.length > 4096 || id.includes('\0') ||
      (!path.posix.isAbsolute(id) && !path.win32.isAbsolute(id))) {
    throw new Error('Invalid season project reference.')
  }
  const picked = await dialog.showOpenDialog(mainWindow!, {
    title: 'Reconnect season project', buttonLabel: 'Select project', properties: ['openFile'],
    filters: [{ name: 'Replay Studio projects', extensions: ['rsproj', 'json'] }],
  })
  if (picked.canceled) return null
  const file = await canonicalize(picked.filePaths[0])
  if (!file || !(await fsp.stat(file)).isFile()) throw new Error('Choose a readable Replay Studio project.')
  const content = await fsp.readFile(file, 'utf8')
  if (!isProject(content)) throw new Error('Choose a valid Replay Studio project.')
  const data = JSON.parse(content)
  const ids = new Set(Array.isArray(data.clips) ? data.clips.map((clip: { id?: unknown } | null) => clip?.id) : [])
  const expected = Array.isArray(expectedClips) ? expectedClips : []
  const missing = expected.filter((clip: unknown) => !ids.has(clip)).length
  const confirm = await dialog.showMessageBox(mainWindow!, {
    type: missing ? 'warning' : 'question', buttons: ['Cancel', 'Reconnect'], defaultId: 0, cancelId: 0,
    message: 'Reconnect this season game?',
    detail: [`Original project\n${id}`, `Selected project\n${file}`,
      missing ? `${missing} saved ${missing === 1 ? 'play was' : 'plays were'} absent from the selected project. These references will remain offline.` : 'Existing season references will follow the selected project.'].join('\n\n'),
  })
  if (confirm.response !== 1) return null
  return seasonLibrary.reconnect(id, file)
})

// Read one saved game at a time. Keep recordings and drawing payloads out of the compact catalog.
ipcMain.handle('library:game', async (event, id: string, locate?: boolean) => {
  const file = isFromProjectEditor(event) && typeof id === 'string' ? await seasonLibrary.fileFor(id) : undefined
  if (!file || await canonicalize(file) !== file || !(await fsp.stat(file)).isFile()) {
    throw new Error('Project unavailable. Check the drive or reconnect the project from its new location.')
  }
  const data = JSON.parse(await fsp.readFile(file, 'utf8'))
  if (!data?.version || !Array.isArray(data.annotations)) throw new Error('Invalid project')
  dialogApprovedReadPaths.add(file)
  const stored = typeof data.videoPath === 'string' ? data.videoPath : ''
  const beside = adjacentVideo(file, stored)
  let source = ''
  const duration = Number(data.sourceDuration)
  if (locate) {
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'Locate original footage', properties: ['openFile'],
      filters: [{ name: 'Videos', extensions: Object.keys(VIDEO_MIME_TYPES).map(ext => ext.slice(1)) }],
    })
    if (picked.canceled) return null
    source = picked.filePaths[0]
  }
  const { version, name, createdAt, teamProfile, clips, playerFeedback, sourceDuration } = data
  const team = teamProfile && { id: teamProfile.id, name: teamProfile.name, season: teamProfile.season,
    opponent: teamProfile.opponent, roster: teamProfile.roster, graphics: teamProfile.graphics }
  const json = JSON.stringify({ version, name, createdAt, teamProfile: team, graphics: data.graphics, clips, playerFeedback, sourceDuration, annotations: [] })
  const linked = await seasonLibrary.linked(file, stored)
  const candidates = source ? [source] : [path.isAbsolute(stored) ? stored : null, linked, beside]
  for (const candidate of candidates) {
    if (!candidate || !(await registerVideoPath(candidate)).success) continue
    if (candidate !== stored && duration > 0) {
      const probe = await probeVideo(candidate, getFfmpegBinaryPath())
      if ('error' in probe || Math.abs(probe.duration - duration) > 0.5) continue
    }
    if (locate) await seasonLibrary.link(id, stored, candidate)
    return { json, source: candidate, projectPath: file }
  }
  if (locate) throw new Error('Choose the original recording with the same duration.')
  return { json, source: '', projectPath: file }
})

ipcMain.handle('project:recent', event => isFromProjectEditor(event) ? projects.recent() : [])
ipcMain.handle('project:history', async (event, file: string, remove: boolean) => {
  if (!isFromProjectEditor(event) || typeof file !== 'string') return null
  if (remove) { await projects.remember(file, true); return null }
  const real = await canonicalize(file)
  if (!real || !dialogApprovedReadPaths.has(real)) return null
  await projects.remember(real)
  return real
})

ipcMain.handle('project:openRecent', async (event, file: string) => {
  if (!isFromProjectEditor(event) || (!(await projects.recent()).includes(file) && !(await seasonLibrary.hasFile(file)))) return false
  if (await canonicalize(file) !== file) return false
  dialogApprovedReadPaths.add(file)
  return true
})

ipcMain.handle('project:previous', async (event, file: string) => {
  const real = await canonicalize(file)
  if (!isFromProjectEditor(event) || !real || !dialogApprovedReadPaths.has(real)) return null
  return projects.previous(real)
})

ipcMain.handle('project:collect', async (event, source: string, content: string) => {
  const real = await canonicalize(source)
  if (!isFromProjectEditor(event) || !real || !registeredVideoPaths.has(real) || !isProject(content)) {
    throw new Error('Choose an open project and registered source video.')
  }
  const size = (await fsp.stat(real)).size / 1024 ** 3
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: 'Collect project and original video', buttonLabel: 'Copy into new folder',
    message: 'Choose where to save the project and a copy of the original video (' + size.toFixed(2) + ' GB).',
    properties: ['openDirectory', 'createDirectory'],
  })
  if (result.canceled) return null
  const file = await collectProject(result.filePaths[0], real, content)
  const approved = await canonicalize(file)
  if (approved) dialogApprovedReadPaths.add(approved)
  shell.showItemInFolder(file)
  return approved || file
})

ipcMain.handle('project:locate', async (event, file: string | null, stored: string, duration: number) => {
  if (!isFromProjectEditor(event) || typeof stored !== 'string') return null
  const real = file && await canonicalize(file)
  if (real && !dialogApprovedReadPaths.has(real)) return null
  const beside = real && adjacentVideo(real, stored)
  const valid = async (candidate: string) => {
    if (!(await registerVideoPath(candidate)).success) return false
    const probe = await probeVideo(candidate, getFfmpegBinaryPath())
    return !('error' in probe) && !(duration > 0 && Math.abs(probe.duration - duration) > 0.5)
  }
  const linked = real && await seasonLibrary.linked(real, stored).catch(() => null)
  if (linked && await valid(linked)) return linked
  if (beside && await valid(beside)) return beside
  let message = 'Locate the original video for this project.'
  while (true) {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: message, message: message + ' ' + stored, buttonLabel: 'Relink video',
      filters: [{ name: 'Video', extensions: Array.from(VIDEO_EXTENSIONS).map(ext => ext.slice(1)) }],
      properties: ['openFile'],
    })
    if (result.canceled) return null
    if (await valid(result.filePaths[0])) return result.filePaths[0]
    message = 'Video unreadable or duration differs. Choose the matching recording.'
  }
})

for (const channel of ['video:waveform', 'video:createProxy']) {
  ipcMain.handle(channel, async (event, file: string, id: string) => {
    const owner = event.sender.id
    if (!isFromProjectEditor(event) || typeof id !== 'string' || !id || id.length > 100) return { error: 'Invalid preview request' }
    const real = await canonicalize(file)
    if (!real || !registeredVideoPaths.has(real) || event.sender.isDestroyed()) return { error: 'Open the source video first' }
    return channel === 'video:waveform'
      ? mediaJobs.waveform(real, getFfmpegBinaryPath(), owner, id)
      : mediaJobs.proxy(real, getFfmpegBinaryPath(), owner, id)
  })
}
ipcMain.handle('video:cancelPreview', (event, id: string) => {
  if (isFromProjectEditor(event)) return mediaJobs.cancel(event.sender.id, id)
})
ipcMain.handle('video:releaseProxy', (event, id: string) => {
  if (isFromProjectEditor(event)) return mediaJobs.releaseProxy(event.sender.id, id)
})

// FFmpeg export handlers
ipcMain.handle('ffmpeg:getVersion', async () => {
  try {
    return await getFFmpegVersion()
  } catch {
    return null
  }
})

ipcMain.handle('ffmpeg:export', async (_event, options: ExportOptions) => {
  // Same capability gate as file:*: read a registered video, write only where a
  // save dialog pointed or an authorized export folder allows.
  const input = await canonicalize(options?.inputPath)
  if (!input || !registeredVideoPaths.has(input)) {
    return { success: false, error: 'Export denied: source video is not a registered file' }
  }
  const output = await canonicalizeTarget(options?.outputPath)
  if (output === input) {
    return { success: false, error: 'Export denied: output would overwrite the source video' }
  }
  const outputAuthorized = output && (dialogApprovedWritePaths.has(output) || (await isInsideAuthorizedExportFolder(output)))
  if (!output || !outputAuthorized) {
    return { success: false, error: 'Export denied: destination was not chosen in a save dialog or an authorized export folder' }
  }
  try {
    await exportVideo(options, (progress: ExportProgress) => {
      // Send progress to renderer
      mainWindow?.webContents.send('export-progress', progress)
    })
    return { success: true }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Export failed' }
  }
})

// Audience view IPC handlers
ipcMain.handle('audience:open', () => {
  createAudienceWindow()
})

ipcMain.handle('audience:close', () => {
  if (audienceWindow) {
    audienceWindow.close()
  }
})

ipcMain.on('audience:frame', (_, frameData: string) => {
  if (audienceWindow && !audienceWindow.isDestroyed()) {
    audienceWindow.webContents.send('audience:frame', frameData)
  }
})

ipcMain.on('audience:laser', (_, pos: { x: number; y: number; visible: boolean }) => {
  if (audienceWindow && !audienceWindow.isDestroyed()) {
    audienceWindow.webContents.send('audience:laser', pos)
  }
})

// Resolve local-video:// protocol to actual file path
ipcMain.handle('video:resolvePath', async (_, videoUrl: string) => {
  return pathFromLocalVideoUrl(videoUrl) ?? videoUrl
})

// The single gate for local-video://. The renderer must call this (and get
// success) before a path can be served — drag-and-drop, recent files and a
// project's stored videoPath all go through here.
ipcMain.handle('video:register', async (_, filePath: string) => {
  return registerVideoPath(filePath)
})

// Multi-clip export (see docs/CLIPS_PLAN.md).

ipcMain.handle('video:probe', async (_, filePath: string) => {
  const real = await canonicalize(filePath)
  if (!real || !registeredVideoPaths.has(real)) {
    return { error: 'Probe denied: source video is not a registered file' }
  }
  return probeVideo(real, getFfmpegBinaryPath())
})

// Export folder setting (electron/exportFolder.ts). The renderer can only ask
// for the current folder or ask main to open the picker; it never supplies a
// path, so nothing becomes writable just because the renderer named it.

const exportFolderFs: ExportFolderFs = {
  readFile: (filePath) => fsp.readFile(filePath, 'utf-8'),
  writeFile: (filePath, data) => fsp.writeFile(filePath, data, 'utf-8'),
  isWritableDirectory: async (dirPath) => {
    try {
      if (!(await fsp.stat(dirPath)).isDirectory()) return false
      await fsp.access(dirPath, fs.constants.W_OK)
      return true
    } catch {
      return false
    }
  },
}

function exportFolderPaths(): ExportFolderPaths {
  return {
    settingsFile: path.join(app.getPath('userData'), 'export-folder.json'),
    downloads: app.getPath('downloads'),
  }
}

// Dev-only test seam: an automated run gets a fixed folder without the native
// picker and without touching the saved setting. Never active in a packaged build.
function e2eExportFolder(): string | undefined {
  return !app.isPackaged ? process.env.REPLAY_E2E_EXPORT_DIR || undefined : undefined
}

/** The current export folder, canonicalized and authorized for export writes this session. */
async function currentExportFolder(): Promise<ExportFolderInfo> {
  const e2e = e2eExportFolder()
  const info = e2e ? { path: e2e, isDefault: false, usable: true } : await loadExportFolder(exportFolderPaths(), exportFolderFs)
  const real = info.usable ? await canonicalize(info.path) : null
  if (!real) return { ...info, usable: false }
  authorizedExportFolders.add(real)
  return { ...info, path: real }
}

/** The main window if it is open; menu actions still run on macOS after it closes. */
function liveMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

function notifyExportFolderChanged(info: ExportFolderInfo) {
  liveMainWindow()?.webContents.send('settings:exportFolderChanged', info)
}

/** Folder picker shared by the File menu and the export dialogs' Change… button; null when cancelled. */
async function chooseExportFolder(): Promise<ExportFolderInfo | null> {
  if (e2eExportFolder()) return currentExportFolder()
  const current = await currentExportFolder()
  const options: Electron.OpenDialogOptions = {
    title: 'Export Folder',
    defaultPath: current.path,
    properties: ['openDirectory', 'createDirectory'],
  }
  const win = liveMainWindow()
  const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options))
  if (result.canceled || result.filePaths.length === 0) return null
  const real = await canonicalize(result.filePaths[0])
  if (!real) throw new Error(`Folder not accessible: ${result.filePaths[0]}`)
  // Checked here so an unwritable pick is an error, not a silent fall back to Downloads.
  if (!(await exportFolderFs.isWritableDirectory(real))) throw new Error(`Folder is not writable: ${real}`)
  await saveExportFolder(exportFolderPaths(), exportFolderFs, real)
  const info = await currentExportFolder()
  notifyExportFolderChanged(info)
  return info
}

async function resetExportFolderSetting(): Promise<ExportFolderInfo> {
  if (!e2eExportFolder()) await resetExportFolder(exportFolderPaths(), exportFolderFs)
  const info = await currentExportFolder()
  notifyExportFolderChanged(info)
  return info
}

async function runExportFolderMenuAction(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (err) {
    const options: Electron.MessageBoxOptions = {
      type: 'error',
      title: 'Export Folder',
      message: "Couldn't change the export folder.",
      detail: err instanceof Error ? err.message : String(err),
    }
    const win = liveMainWindow()
    try {
      await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
    } catch (boxErr) {
      console.error('Export folder error dialog failed:', boxErr)
    }
  }
}

ipcMain.handle('voice:requestMicrophone', async (event) => {
  if (!isFromMainWindow(event.sender)) return false
  if (process.platform !== 'darwin') return true
  return systemPreferences.askForMediaAccess('microphone')
})

ipcMain.handle('settings:getExportFolder', () => currentExportFolder())

ipcMain.handle('settings:chooseExportFolder', (event) => {
  if (!isFromMainWindow(event.sender)) return null
  return chooseExportFolder()
})

ipcMain.handle('settings:resetExportFolder', (event) => {
  if (!isFromMainWindow(event.sender)) return currentExportFolder()
  return resetExportFolderSetting()
})

/** True only for calls made from the main window (not the audience window). */
function isFromMainWindow(sender: WebContents): boolean {
  return mainWindow !== null && !mainWindow.isDestroyed() && sender === mainWindow.webContents
}

ipcMain.handle('clip:encodeStart', async (event, options: ClipEncodeStartOptions): Promise<ClipEncodeStartResult> => {
  if (!isFromMainWindow(event.sender)) {
    return { ok: false, error: 'Encode denied: caller is not the main window' }
  }
  if (!options || typeof options !== 'object') {
    return { ok: false, error: 'Invalid options' }
  }

  const source = await canonicalize(options.sourcePath)
  if (!source || !registeredVideoPaths.has(source)) {
    return { ok: false, error: 'Encode denied: source video is not a registered file' }
  }
  // A reel part (docs/REEL_PLAN.md) either goes to the reel's temp dir, in
  // which case `outputPath` is ignored, or is also kept as a normal export.
  const reel = options.reel
  if (
    reel !== undefined &&
    (!reel || typeof reel !== 'object' || typeof reel.reelId !== 'string' || typeof reel.keep !== 'boolean')
  ) {
    return { ok: false, error: 'Invalid reel part' }
  }
  if (options.voice !== undefined) {
    const voiceError = validateVoiceMix(options.voice)
    if (voiceError) return { ok: false, error: `Encode denied: ${voiceError}` }
  }

  let output: string | null = null
  if (!reel || reel.keep) {
    output = await canonicalizeTarget(options.outputPath)
    if (output === source) {
      return { ok: false, error: 'Encode denied: output would overwrite the source video' }
    }
    const outputAuthorized = output && (productionFiles.allows(output) || dialogApprovedWritePaths.has(output) || (await isInsideAuthorizedExportFolder(output)))
    if (!output || !outputAuthorized) {
      return { ok: false, error: 'Encode denied: destination was not chosen in a save dialog or an authorized export folder' }
    }
  }

  const probe = await probeVideo(source, getFfmpegBinaryPath())
  if ('error' in probe) {
    return { ok: false, error: `Encode denied: could not probe source audio: ${probe.error}` }
  }

  let reelPartIndex = -1
  if (reel) {
    const reserved = reserveReelPart(
      reel.reelId,
      {
        sourcePath: source,
        width: options.width,
        height: options.height,
        fps: options.fps,
        quality: options.quality,
        hasAudio: probe.hasAudio || options.voice !== undefined || options.forceAudio === true,
      },
      options.frameCount,
      output
    )
    if (!reserved.ok) return { ok: false, error: reserved.error }
    output = reserved.outputPath
    reelPartIndex = reserved.index
  }

  const started = await startClipEncodeJob({ ...options, sourcePath: source, outputPath: output as string }, probe.hasAudio, probe.fps)
  if (started.ok && reel && !linkReelPartJob(started.jobId, reel.reelId, reelPartIndex)) {
    await cancelClipEncodeJob(started.jobId)
    return { ok: false, error: 'Cancelled' }
  }
  return started
})

ipcMain.handle(
  'clip:encodeAddOverlay',
  async (event, jobId: string, rgba: Uint8Array): Promise<ClipEncodeAddOverlayResult> => {
    if (!isFromMainWindow(event.sender)) return { ok: false, error: 'Encode denied: caller is not the main window' }
    if (typeof jobId !== 'string' || !(rgba instanceof Uint8Array)) return { ok: false, error: 'Invalid arguments' }
    return addOverlayToJob(jobId, Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength))
  }
)

ipcMain.handle(
  'clip:encodeRun',
  async (event, jobId: string, payload: ClipEncodeRunOptions): Promise<ClipExportResult> => {
    if (!isFromMainWindow(event.sender)) {
      return { success: false, error: 'Encode denied: caller is not the main window' }
    }
    if (typeof jobId !== 'string' || !payload || typeof payload !== 'object') {
      return { success: false, error: 'Invalid arguments' }
    }
    const result = await runClipEncodeJob(jobId, payload, getFfmpegBinaryPath(), (percent) => {
      mainWindow?.webContents.send('clip:encodeProgress', { jobId, percent })
    })
    completeReelPartJob(jobId, result.success)
    return result
  }
)

ipcMain.handle('clip:encodeCancel', async (event, jobId: string) => {
  if (!isFromMainWindow(event.sender)) return
  if (typeof jobId !== 'string') return
  completeReelPartJob(jobId, false)
  await cancelClipEncodeJob(jobId)
})

// Highlight reel (see docs/REEL_PLAN.md): parts are clip encode jobs started
// with `reel`; this joins them.

ipcMain.handle('reel:start', async (event, options: ReelStartOptions): Promise<ReelStartResult> => {
  if (!isFromMainWindow(event.sender)) return { ok: false, error: 'Reel denied: caller is not the main window' }
  if (!options || typeof options !== 'object') return { ok: false, error: 'Invalid options' }
  if ('preview' in options) {
    if (options.preview !== true || 'outputPath' in options) return { ok: false, error: 'Invalid preview options' }
    const started = await startReelJob(null)
    if (started.ok && !isFromMainWindow(event.sender)) {
      await cancelReelJob(started.reelId)
      return { ok: false, error: 'Cancelled' }
    }
    return started
  }
  const output = await canonicalizeTarget(options.outputPath)
  if (!output || path.extname(output).toLowerCase() !== '.mp4' || registeredVideoPaths.has(output)) {
    return { ok: false, error: 'Reel denied: invalid destination' }
  }
  const outputAuthorized = dialogApprovedWritePaths.has(output) || (await isInsideAuthorizedExportFolder(output))
  if (!outputAuthorized) {
    return { ok: false, error: 'Reel denied: destination was not chosen in a save dialog or an authorized export folder' }
  }
  return startReelJob(output)
})

ipcMain.handle('reel:assemble', async (event, reelId: string, payload: ReelAssembleOptions): Promise<ReelAssembleResult> => {
  if (!isFromMainWindow(event.sender)) return { success: false, error: 'Reel denied: caller is not the main window' }
  if (typeof reelId !== 'string' || !payload || typeof payload !== 'object') return { success: false, error: 'Invalid arguments' }
  const result = await assembleReelJob(reelId, payload, getFfmpegBinaryPath(), (percent) => {
    mainWindow?.webContents.send('reel:progress', { reelId, percent })
  })
  return result.success && getReelPreviewPath(reelId)
    ? { ...result, previewUrl: `${REEL_PREVIEW_URL_BASE}${reelId}` }
    : result
})

ipcMain.handle('feedback:createFolder', async (event, folder: unknown): Promise<FeedbackFolderResult> => {
  if (!isFromMainWindow(event.sender) || typeof folder !== 'string') return { ok: false, error: 'Invalid export folder' }
  const root = await canonicalize(folder)
  if (!root || !authorizedExportFolders.has(root)) return { ok: false, error: 'Choose an export folder first' }
  try {
    const date = new Date().toISOString().slice(0, 10)
    const output = await fsp.mkdtemp(path.join(root, `Player Feedback ${date} - `))
    if (!isFromMainWindow(event.sender)) {
      await fsp.rmdir(output)
      return { ok: false, error: 'Cancelled' }
    }
    feedbackFolders.add(output)
    return { ok: true, path: output }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not create a feedback folder' }
  }
})

ipcMain.handle('feedback:summary', async (event, payload: unknown): Promise<FeedbackSummaryResult> => {
  if (!isFromMainWindow(event.sender) || !validFeedbackSummary(payload) || feedbackJobs.has(payload.jobId)) {
    return { ok: false, error: 'Invalid feedback summary' }
  }
  const controller = new AbortController()
  feedbackJobs.set(payload.jobId, controller)
  try {
    const real = await canonicalize(payload.videoPath)
    if (!real || path.extname(real).toLowerCase() !== '.mp4' || !feedbackFolders.has(path.dirname(real))) {
      return { ok: false, error: 'Export the video to a feedback folder first' }
    }
    return await exportFeedbackSummary({ ...payload, videoPath: real }, getFfmpegBinaryPath(), controller.signal)
  } finally {
    feedbackJobs.delete(payload.jobId)
  }
})

ipcMain.handle('feedback:cancelSummary', (event, jobId: string) => {
  if (isFromMainWindow(event.sender) && typeof jobId === 'string') feedbackJobs.get(jobId)?.abort()
})

ipcMain.handle('production:begin', event => {
  if (!isFromProjectEditor(event)) throw new Error('Production unavailable')
  return productionFiles.begin()
})
ipcMain.handle('production:part', (event, id: string) => {
  if (!isFromProjectEditor(event)) throw new Error('Production unavailable')
  return productionFiles.part(id)
})
ipcMain.handle('production:release', (event, id: string, keep: boolean) => {
  if (!isFromProjectEditor(event)) return
  if (!keep) registeredVideoPaths.delete(productionFiles.preview(id))
  return productionFiles.release(id, keep === true)
})

ipcMain.handle('season:exportReel', async (event, requested: unknown): Promise<SeasonReelResult> => {
  if (!isFromMainWindow(event.sender) || !validSeasonReelRequest(requested)) {
    return { status: 'error', error: 'Invalid season reel' }
  }
  if (seasonJobs.size > 0) return { status: 'error', error: 'A season reel export is already running' }
  const controller = new AbortController()
  const cancelled = (): SeasonReelResult => ({
    status: (abandoningQueue || pausedSeasonJobs.has(controller)) && requested.target !== 'preview' ? 'paused' : 'cancelled',
  })
  seasonJobs.set(requested.id, controller)
  try {
    const sources = new Map<string, string>()
    const sourceFor = async (file: string) => {
      const cached = sources.get(file)
      if (cached) return cached
      const real = await canonicalize(file)
      if (!real || (!registeredVideoPaths.has(real) && !productionFiles.allows(real))) {
        throw new Error('A source is offline. Reconnect the game and retry.')
      }
      sources.set(file, real)
      return real
    }
    const clips = []
    for (const clip of requested.clips) {
      if (clip.cardPng) clips.push(clip)
      else clips.push({
        ...clip, videoPath: await sourceFor(clip.videoPath),
        compare: clip.compare ? { ...clip.compare, videoPath: await sourceFor(clip.compare.videoPath) } : undefined,
      })
    }
    const folder = await currentExportFolder()
    controller.signal.throwIfAborted()
    const window = liveMainWindow()
    if (!window || window.webContents !== event.sender) return cancelled()
    const name = sanitizeFilenameComponent(requested.title).slice(0, 110) || 'Season reel'
    let output: string
    if (requested.target === 'preview') {
      output = productionFiles.preview(requested.productionId ?? '')
    } else if (requested.target === 'folder') {
      if (!folder.usable) throw new Error('Choose an accessible export folder before retrying.')
      output = path.join(folder.path, name + ' - ' + randomUUID().slice(0, 12) + '.mp4')
    } else {
      const selection = await dialog.showSaveDialog(window, {
        title: 'Export season reel',
        defaultPath: path.join(folder.path, name + '.mp4'),
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
      })
      if (selection.canceled || !selection.filePath || controller.signal.aborted) return cancelled()
      const parent = await canonicalize(path.dirname(selection.filePath))
      if (!parent || path.extname(selection.filePath).toLowerCase() !== '.mp4') {
        return { status: 'error', error: 'Choose an MP4 destination in an existing folder' }
      }
      output = path.join(parent, path.basename(selection.filePath))
      if (registeredVideoPaths.has(await canonicalize(output) ?? '')) throw new Error('Choose a destination other than an open source video.')
    }
    const completion = encodeSeasonReel(
      { ...requested, clips }, output, getFfmpegBinaryPath(), controller.signal,
      (progress) => {
        if (!event.sender.isDestroyed() && isFromMainWindow(event.sender)) {
          event.sender.send('season:reelProgress', progress)
        }
      },
    )
    seasonEncodes.add(completion)
    try {
      const result = await completion
      if (result.status === 'saved') {
        if (requested.target === 'preview') registeredVideoPaths.add(result.path)
        else seasonOutputs.add(result.path)
      }
      return result.status === 'cancelled' ? cancelled() : result
    } finally {
      seasonEncodes.delete(completion)
    }
  } catch (error) {
    if (controller.signal.aborted) return cancelled()
    return { status: 'error', error: error instanceof Error ? error.message : 'Could not export the season reel' }
  } finally {
    seasonJobs.delete(requested.id)
  }
})

ipcMain.handle('season:cancelReel', (event, id: string) => {
  if (isFromMainWindow(event.sender) && typeof id === 'string') seasonJobs.get(id)?.abort()
})

// Reveals an exported file in the system file manager. Only files inside a
// folder authorized as an export folder or a saved season reel.
ipcMain.handle('shell:showExportedFile', async (event, filePath: string) => {
  if (!isFromMainWindow(event.sender)) return false
  const target = await canonicalize(filePath)
  if (!target) return false
  const feedbackSummary = path.extname(target).toLowerCase() === '.pdf' && feedbackFolders.has(path.dirname(target))
  if (!feedbackSummary && !seasonOutputs.has(target) && !(await isInsideAuthorizedExportFolder(target))) return false
  shell.showItemInFolder(target)
  return true
})

ipcMain.handle('reel:cancel', async (event, reelId: string) => {
  if (!isFromMainWindow(event.sender)) return
  if (typeof reelId !== 'string') return
  await cancelReelJob(reelId)
})

ipcMain.handle('reel:releasePreview', async (event, reelId: string) => {
  if (!isFromMainWindow(event.sender) || typeof reelId !== 'string') return
  await releaseReelPreview(reelId)
})

// Auto-update IPC (see electron/updater.ts). Both channels are also reachable
// from the "Check for Updates…" menu item, which calls the same controller
// methods directly rather than round-tripping through IPC.
ipcMain.handle('update:check', async () => {
  return updaterController.checkForUpdatesNow()
})

ipcMain.handle('update:install', (event) => {
  if (!isFromProjectEditor(event)) return
  const install = () => updaterController.installNow()
  if (!deferDirtyProjectAction(install)) install()
})

/** "Check for Updates…" menu handler: same check as the IPC channel, surfaced via a native dialog instead of the renderer. */
async function checkForUpdatesFromMenu() {
  const result = await updaterController.checkForUpdatesNow()
  const version = app.getVersion()
  const detail = `Current version: ${version}`

  if (result.status === 'unsupported') {
    dialog.showMessageBox(mainWindow!, {
      type: 'info',
      title: 'Check for Updates',
      message: 'Automatic updates are not supported for this install type.',
      detail: `${detail}\n\nOnly the Linux AppImage and Windows installers can update automatically.`,
    })
    return
  }
  if (result.status === 'error') {
    dialog.showMessageBox(mainWindow!, {
      type: 'error',
      title: 'Check for Updates',
      message: 'Update check failed.',
      detail: `${detail}\n\n${result.message ?? 'Unknown error'}`,
    })
    return
  }
  if (result.status === 'available') {
    dialog.showMessageBox(mainWindow!, {
      type: 'info',
      title: 'Check for Updates',
      message: `Downloading update v${result.version}…`,
      detail: `${detail}\n\nReplay Studio will let you know when it's ready to install.`,
    })
    return
  }
  dialog.showMessageBox(mainWindow!, {
    type: 'info',
    title: 'Check for Updates',
    message: "You're up to date.",
    detail,
  })
}

app.whenReady().then(() => {
  // Serve local video files (modern replacement for registerFileProtocol),
  // allowlist-checked and with Range support so <video> can seek.
  protocol.handle('local-video', handleLocalVideoRequest)
  currentExportFolder().catch((err) => console.error('Could not load the export folder setting:', err))

  createWindow()
  updaterController.start(() => mainWindow)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', (event) => {
  if (deferDirtyProjectAction(() => app.quit()) || keepExporting()) {
    event.preventDefault()
    return
  }
  if (seasonEncodes.size > 0) {
    event.preventDefault()
    if (!seasonQuitPending) {
      seasonQuitPending = true
      seasonJobs.forEach((job) => job.abort())
      void Promise.allSettled(Array.from(seasonEncodes)).then(() => {
        seasonQuitPending = false
        app.quit()
      })
    }
    return
  }
  void mediaJobs.dispose().catch(error => console.warn('Preview cleanup failed', error))
  void cancelAllClipEncodeJobs()
  void cancelAllReelJobs()
  feedbackJobs.forEach((job) => job.abort())
  seasonJobs.forEach((job) => job.abort())
  updaterController.stop()
})
