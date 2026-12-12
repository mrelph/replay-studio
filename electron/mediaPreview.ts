import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import type { MediaWaveformResult, PlaybackProxyResult } from '../src/types/mediaPreview'

const AUDIO_SAMPLE_RATE = 4000
const AUDIO_CHANNELS = 2
const INITIAL_WINDOW_SAMPLES = AUDIO_SAMPLE_RATE * AUDIO_CHANNELS / 20
const MAX_PEAKS = 256_000
const MAX_STDERR = 8192

/** Collect peaks directly from FFmpeg's stream, retaining two channels so downmixing cannot hide a peak. */
export class WaveformPeaks {
  private pendingByte: number | null = null
  private windowSamples = INITIAL_WINDOW_SAMPLES
  private sampleCount = 0
  private peak = 0
  private readonly peaks: number[] = []

  push(chunk: Buffer): void {
    if (!chunk.length) return
    let offset = 0
    if (this.pendingByte !== null) {
      this.pushSample((this.pendingByte | (chunk[0] << 8)) << 16 >> 16)
      this.pendingByte = null
      offset = 1
    }
    for (; offset + 1 < chunk.length; offset += 2) {
      this.pushSample(chunk.readInt16LE(offset))
    }
    if (offset < chunk.length) this.pendingByte = chunk[offset]
  }

  result(): MediaWaveformResult {
    const peaks = new Float32Array(this.peaks.length + Number(this.sampleCount > 0))
    for (let i = 0; i < this.peaks.length; i++) peaks[i] = this.peaks[i] / 32768
    if (this.sampleCount > 0) peaks[this.peaks.length] = this.peak / 32768
    return {
      peaks: peaks.length ? peaks : null,
      secondsPerPeak: this.windowSamples / (AUDIO_SAMPLE_RATE * AUDIO_CHANNELS),
    }
  }

  private pushSample(sample: number): void {
    this.peak = Math.max(this.peak, Math.abs(sample))
    if (++this.sampleCount < this.windowSamples) return
    this.peaks.push(this.peak)
    this.peak = 0
    this.sampleCount = 0
    // Merge adjacent bins on very long sources while keeping the peaks on their original timestamps.
    if (this.peaks.length === MAX_PEAKS) {
      for (let i = 0; i < MAX_PEAKS / 2; i++) {
        this.peaks[i] = Math.max(this.peaks[i * 2], this.peaks[i * 2 + 1])
      }
      this.peaks.length = MAX_PEAKS / 2
      this.windowSamples *= 2
    }
  }
}

function runFfmpeg(
  ffmpegPath: string,
  args: string[],
  signal: AbortSignal,
  onData?: (data: Buffer) => void,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const child = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], signal, windowsHide: true,
    })
    let stderr = ''
    let failure: Error | undefined
    if (onData) child.stdout.on('data', onData)
    else child.stdout.resume()
    child.stderr.on('data', (data: Buffer) => { stderr = (stderr + data.toString()).slice(-MAX_STDERR) })
    child.once('error', (error) => { failure = error })
    child.once('close', (code) => {
      if (failure) reject(failure)
      else resolve({ code, stderr })
    })
  })
}

type Job = { owner: number; controller: AbortController; completion: Promise<unknown> }
type Proxy = { owner: number; filePath: string }

export class MediaPreviewJobs {
  private readonly jobs = new Map<string, Job>()
  private readonly proxies = new Map<string, Proxy>()
  private readonly earlyCancellations = new Set<string>()
  private directory: Promise<string> | null = null
  private disposed = false

  constructor(private readonly tempDirectory: string) {}

  waveform(sourcePath: string, ffmpegPath: string, owner: number, requestId: string): Promise<MediaWaveformResult> {
    return this.run(owner, requestId, async (signal) => {
      const waveform = new WaveformPeaks()
      const { code, stderr } = await runFfmpeg(ffmpegPath, [
        '-i', sourcePath, '-map', '0:a:0', '-vn', '-sn', '-dn',
        '-af', `aresample=${AUDIO_SAMPLE_RATE}:async=1:first_pts=0`,
        '-ac', String(AUDIO_CHANNELS), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
      ], signal, (data) => waveform.push(data))
      signal.throwIfAborted()
      if (code === 0 || stderr.includes("Stream map '0:a:0' matches no streams")) return waveform.result()
      return { error: stderr.trim() || 'Could not read the source audio' }
    })
  }

  proxy(sourcePath: string, ffmpegPath: string, owner: number, requestId: string): Promise<PlaybackProxyResult> {
    return this.run(owner, requestId, async (signal) => {
      this.directory ??= mkdtemp(path.join(this.tempDirectory, 'replay-preview-')).catch((error) => {
        this.directory = null
        throw error
      })
      const directory = await this.directory
      const proxyId = randomUUID()
      const filePath = path.join(directory, `${proxyId}.mp4`)
      try {
        const { code, stderr } = await runFfmpeg(ffmpegPath, [
          '-threads', '2', '-i', sourcePath, '-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn',
          '-filter_threads', '1', '-vf', "scale='min(iw,960)':'min(ih,540)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          '-c:v', 'libx264', '-threads:v', '2', '-preset', 'veryfast', '-tune', 'fastdecode',
          '-pix_fmt', 'yuv420p', '-crf', '26', '-maxrate', '2M', '-bufsize', '4M', '-bf', '0',
          '-force_key_frames', 'expr:gte(t,n_forced*1)', '-fps_mode', 'passthrough', '-enc_time_base', '-1',
          '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', filePath,
        ], signal)
        signal.throwIfAborted()
        if (code !== 0) return { error: stderr.trim() || 'Could not generate a playback proxy' }
        this.proxies.set(proxyId, { owner, filePath })
        return { proxyId }
      } finally {
        if (!this.proxies.has(proxyId)) await rm(filePath, { force: true }).catch(() => {})
      }
    })
  }

  getProxyPath(proxyId: string): string | null {
    return this.proxies.get(proxyId)?.filePath ?? null
  }

  async releaseProxy(owner: number, proxyId: string): Promise<void> {
    const proxy = this.proxies.get(proxyId)
    if (!proxy || proxy.owner !== owner) return
    this.proxies.delete(proxyId)
    await rm(proxy.filePath, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }).catch(() => {})
  }

  cancel(owner: number, requestId: string): void {
    if (typeof requestId !== 'string' || !requestId || requestId.length > 100) return
    const key = `${owner}:${requestId}`
    const job = this.jobs.get(key)
    if (job) {
      job.controller.abort()
      return
    }
    // Cancel can arrive while IPC validates the source path, before a process exists.
    if (this.earlyCancellations.size >= 256) {
      const oldest = this.earlyCancellations.values().next().value
      if (oldest) this.earlyCancellations.delete(oldest)
    }
    this.earlyCancellations.add(key)
  }

  cancelOwner(owner: number): void {
    for (const job of Array.from(this.jobs.values())) {
      if (job.owner === owner) job.controller.abort()
    }
    for (const [id, proxy] of Array.from(this.proxies)) {
      if (proxy.owner === owner) void this.releaseProxy(owner, id)
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const pending = Array.from(this.jobs.values())
    for (const job of pending) job.controller.abort()
    await Promise.allSettled(pending.map((job) => job.completion))
    this.proxies.clear()
    if (!this.directory) return
    const directory = await this.directory.catch(() => null)
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }).catch(() => {})
  }

  private run<T>(owner: number, requestId: string, work: (signal: AbortSignal) => Promise<T>): Promise<T | { error: string }> {
    if (this.disposed) return Promise.resolve({ error: 'Media preview is shutting down' })
    if (typeof requestId !== 'string' || !requestId || requestId.length > 100) {
      return Promise.resolve({ error: 'Invalid media preview request' })
    }
    const key = `${owner}:${requestId}`
    if (this.earlyCancellations.delete(key)) return Promise.resolve({ error: 'Cancelled' })
    if (this.jobs.has(key)) return Promise.resolve({ error: 'Media preview request is already running' })
    const controller = new AbortController()
    const completion = work(controller.signal).catch((error: unknown) => ({
      error: controller.signal.aborted ? 'Cancelled' : error instanceof Error ? error.message : 'Media preview failed',
    })).finally(() => this.jobs.delete(key))
    this.jobs.set(key, { owner, controller, completion })
    return completion
  }
}
