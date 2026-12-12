import { execFile } from 'child_process'
import { constants } from 'fs'
import fsp from 'fs/promises'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { BrowserWindow } from 'electron'
import { FEEDBACK_CLASSIFICATIONS, type FeedbackSummaryRequest, type FeedbackSummaryResult } from '../src/types/feedback'

const runFile = promisify(execFile)
const MAX_CLIPS = 400

function shortString(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit
}

export function validFeedbackSummary(input: unknown): input is FeedbackSummaryRequest {
  if (!input || typeof input !== 'object') return false
  const request = input as FeedbackSummaryRequest
  return shortString(request.jobId, 64) && !!request.jobId
    && shortString(request.videoPath, 4096) && !!request.videoPath
    && shortString(request.playerName, 140) && !!request.playerName.trim()
    && shortString(request.comments, 2000) && shortString(request.objectives, 2000)
    && Array.isArray(request.clips) && request.clips.length > 0 && request.clips.length <= MAX_CLIPS
    && request.clips.every((clip) => clip && shortString(clip.name, 2000)
      && shortString(clip.sourceRange, 64)
      && (clip.classification === null || FEEDBACK_CLASSIFICATIONS.includes(clip.classification))
      && Number.isFinite(clip.captureTime) && clip.captureTime >= 0)
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function noteBlock(label: string, value: string) {
  return value.trim() ? `<section><h2>${label}</h2><p>${escapeHtml(value.trim())}</p></section>` : ''
}

export function feedbackSummaryHtml(request: FeedbackSummaryRequest, frames: Buffer[]) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(request.playerName)} | Player Feedback</title>
<style>
  @page { size: Letter; margin: 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #172237; font: 11pt/1.45 system-ui, sans-serif; }
  header { border-top: 4pt solid #2563eb; padding: 14pt 0; border-bottom: 1pt solid #cbd5e1; margin-bottom: 16pt; }
  header p { margin: 0; color: #315ba1; font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; }
  h1 { margin: 2pt 0; font-size: 25pt; overflow-wrap: anywhere; }
  h2 { margin: 0 0 4pt; font-size: 13pt; break-after: avoid; }
  h3 { font-size: 11pt; margin: 0; }
  section { margin-bottom: 14pt; }
  p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  ol { margin: 0; padding: 0; list-style: none; }
  li { margin-bottom: 10pt; border: 1pt solid #cbd5e1; border-radius: 6pt; padding: 9pt; break-inside: avoid; }
  .clip { display: grid; grid-template-columns: 34% 1fr; gap: 10pt; align-items: start; overflow-wrap: anywhere; }
  .clip img { display: block; width: 100%; max-height: 135pt; object-fit: contain; background: #172237; border-radius: 3pt; }
  .category { color: #174891; font-weight: 700; }
  .range { color: #475569; font-size: 9pt; margin: 2pt 0 5pt; }
</style></head><body>
<header><p>Player feedback</p><h1>${escapeHtml(request.playerName)}</h1></header>
${noteBlock('Coach comments', request.comments)}
${noteBlock('Objectives', request.objectives)}
<section><h2>Video review</h2><ol>
${request.clips.map((clip, index) => `<li><div class="clip">
<img alt="" src="data:image/jpeg;base64,${frames[index].toString('base64')}">
<div><h3>${index + 1}. ${escapeHtml(clip.name)}</h3>
<p class="range">${clip.classification ? `<span class="category">${clip.classification}</span> · ` : ''}${escapeHtml(clip.sourceRange)}</p>
</div></div></li>`).join('\n')}
</ol></section></body></html>`
}

export async function exportFeedbackSummary(
  request: FeedbackSummaryRequest,
  ffmpegPath: string,
  signal: AbortSignal,
): Promise<FeedbackSummaryResult> {
  let browser: BrowserWindow | undefined
  let tempDir: string | undefined
  const closePrintWindow = () => {
    if (browser && !browser.isDestroyed()) browser.destroy()
  }
  signal.addEventListener('abort', closePrintWindow, { once: true })
  try {
    const frames: Buffer[] = []
    for (const clip of request.clips) {
      signal.throwIfAborted()
      const { stdout } = await runFile(ffmpegPath, [
        '-hide_banner', '-loglevel', 'error', '-ss', clip.captureTime.toFixed(6), '-i', request.videoPath,
        '-frames:v', '1', '-an', '-vf', 'scale=640:360:force_original_aspect_ratio=decrease',
        '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1',
      ], { encoding: 'buffer', maxBuffer: 1024 * 1024, signal, timeout: 30_000, windowsHide: true })
      if (!stdout.length) throw new Error(`Could not capture a frame for “${clip.name}”.`)
      frames.push(stdout)
    }

    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'replay-feedback-'))
    const htmlPath = path.join(tempDir, 'summary.html')
    await fsp.writeFile(htmlPath, feedbackSummaryHtml(request, frames))
    signal.throwIfAborted()
    browser = new BrowserWindow({ show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } })
    await browser.loadFile(htmlPath)
    const pdf = await browser.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })
    signal.throwIfAborted()

    const outputPath = request.videoPath.replace(/\.mp4$/i, '.pdf')
    const pdfPath = path.join(tempDir, 'summary.pdf')
    await fsp.writeFile(pdfPath, pdf)
    signal.throwIfAborted()
    await fsp.copyFile(pdfPath, outputPath, constants.COPYFILE_EXCL)
    return { ok: true, path: outputPath }
  } catch (error) {
    return { ok: false, error: signal.aborted ? 'Cancelled' : (error instanceof Error ? error.message : 'Could not create the PDF summary') }
  } finally {
    signal.removeEventListener('abort', closePrintWindow)
    closePrintWindow()
    if (tempDir) await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}
