// @vitest-environment node
import { execFile } from 'node:child_process'
import { access, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { probeVideo } from './clipExport'
import { getFfmpegBinaryPath } from './ffmpegExport'
import { MediaPreviewJobs, WaveformPeaks } from './mediaPreview'

describe('WaveformPeaks', () => {
  it('keeps signed peaks from both channels when a sample spans two chunks', () => {
    const wave = new WaveformPeaks()
    const audio = Buffer.alloc(804)
    audio.writeInt16LE(-32768, 2)
    audio.writeInt16LE(16384, 800)
    wave.push(audio.subarray(0, 3))
    wave.push(audio.subarray(3))
    expect(wave.result()).toEqual({ peaks: new Float32Array([1, 0.5]), secondsPerPeak: 0.05 })
  })
})

describe('FFmpeg media previews', () => {
  const ffmpegPath = getFfmpegBinaryPath()
  const ffmpeg = (...args: string[]) => promisify(execFile)(ffmpegPath, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args])
  let dir: string
  let source: string
  let silent: string
  let jobs: MediaPreviewJobs

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'replay-media-test-'))
    jobs = new MediaPreviewJobs(dir)
    source = path.join(dir, 'original.mp4')
    silent = path.join(dir, 'silent.mp4')
    await ffmpeg(
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=60000/1001',
      '-itsoffset', '0.3', '-f', 'lavfi', '-i', 'sine=frequency=300',
      '-t', '0.8', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', source,
    )
    await ffmpeg('-i', source, '-an', '-c:v', 'copy', silent)
  })

  afterAll(async () => {
    await jobs?.dispose()
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('leaves delayed audio in its source-time position and accepts clips without audio', async () => {
    const result = await jobs.waveform(source, ffmpegPath, 1, 'waveform-with-audio')
    if ('error' in result) throw new Error(result.error)
    expect(result.secondsPerPeak).toBe(0.05)
    expect(Array.from(result.peaks!.slice(0, 5))).toEqual([0, 0, 0, 0, 0])
    expect(result.peaks![7]).toBeGreaterThan(0.04)
    await expect(jobs.waveform(silent, ffmpegPath, 1, 'silent-waveform')).resolves.toEqual({
      peaks: null,
      secondsPerPeak: 0.05,
    })
  })

  it('produces a smaller seekable copy at the source frame rate and releases it by owner', async () => {
    const original = await probeVideo(source, ffmpegPath)
    if ('error' in original) throw new Error(original.error)
    const result = await jobs.proxy(source, ffmpegPath, 1, 'small-copy')
    if ('error' in result) throw new Error(result.error)
    const proxyPath = jobs.getProxyPath(result.proxyId)!
    expect(await probeVideo(proxyPath, ffmpegPath)).toMatchObject({
      width: 960,
      height: 540,
      fps: original.fps,
      hasAudio: true,
    })
    await ffmpeg('-ss', '0.5', '-i', proxyPath, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-')
    expect((await stat(proxyPath)).size).toBeLessThan((await stat(source)).size)
    await jobs.releaseProxy(2, result.proxyId)
    expect(jobs.getProxyPath(result.proxyId)).toBe(proxyPath)
    await jobs.releaseProxy(1, result.proxyId)
    expect(jobs.getProxyPath(result.proxyId)).toBeNull()
    await expect(access(proxyPath)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(access(source)).resolves.toBeUndefined()
  })

  it('cancels a request before source registration or after processing starts', async () => {
    jobs.cancel(1, 'early')
    await expect(jobs.waveform(source, ffmpegPath, 1, 'early')).resolves.toEqual({ error: 'Cancelled' })
    const running = jobs.waveform(source, ffmpegPath, 1, 'running')
    jobs.cancel(1, 'running')
    await expect(running).resolves.toEqual({ error: 'Cancelled' })
  })
})
