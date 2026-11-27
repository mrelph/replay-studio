// @vitest-environment node
// A take from its pieces to the exported audio: the renderer side as clipRenderer.ts runs it, then the main-process
// encode job with real ffmpeg (skipped when the binary is missing).
import { describe, it, expect, afterAll } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import fsp from 'fs/promises'
import os from 'os'
import path from 'path'
import type { VoiceClip } from '@/types/voice'
import { frameStart, timeForFrame } from '@/utils/frames'
import { buildOutputTimeline } from './outputTimeline'
import { alignVoiceToCarriers, buildVoiceMix, placeVoice, withVoiceFreezes } from './voiceMix'
import { runClipEncodeJob, startClipEncodeJob } from '../../electron/clipExport'
import { getFfmpegBinaryPath } from '../../electron/ffmpegExport'

function resolveFfmpeg(): string | null {
  try {
    const candidate = getFfmpegBinaryPath()
    if (spawnSync(candidate, ['-version']).status === 0) return candidate
  } catch {
    // fall through to system ffmpeg
  }
  return spawnSync('ffmpeg', ['-version']).status === 0 ? 'ffmpeg' : null
}

const ffmpegPath = resolveFfmpeg()
const describeIfFfmpeg = ffmpegPath ? describe : describe.skip
const RATE = 48000
const FPS = 30
const W = 160
const H = 90
const TAKE = 'take-1'
const T = (k: number) => timeForFrame(k, FPS)

/** Frozen on frame f for 3 s, play 3 s of source (to frame f + 90), frozen there for 3 s: the brief's frozen 0–3, playing 3–6, frozen 6–9. */
function pieces(f: number): VoiceClip[] {
  const d = T(f + 90) - T(f)
  const piece = (id: string, startTime: number, duration: number, frozen: boolean, offset: number, hold?: number): VoiceClip => ({
    id, startTime, duration, frozen, mime: 'audio/webm', take: hold === undefined ? { id: TAKE, offset } : { id: TAKE, offset, hold },
  })
  return [piece('a', T(f), 3, true, 0, 3), piece('b', T(f), d, false, 3), piece('c', T(f + 90), 3, true, 3 + d, 3)]
}

/** Frequency (Hz) in output seconds [from, to), from the interpolated times of its rising zero crossings. */
function frequency(pcm: Float64Array, from: number, to: number): number {
  const crossings: number[] = []
  for (let i = Math.max(1, Math.round(from * RATE)); i < Math.min(pcm.length, Math.round(to * RATE)); i++) {
    if (pcm[i - 1] < 0 && pcm[i] >= 0) crossings.push((i - 1 + -pcm[i - 1] / (pcm[i] - pcm[i - 1])) / RATE)
  }
  if (crossings.length < 3) return 0
  return (crossings.length - 1) / (crossings[crossings.length - 1] - crossings[0])
}

function rms(pcm: Float64Array, from: number, seconds: number): number {
  const a = Math.round(from * RATE)
  const n = Math.round(seconds * RATE)
  let sum = 0
  for (let i = a; i < a + n; i++) sum += pcm[i] * pcm[i]
  return Math.sqrt(sum / n)
}

describeIfFfmpeg('a take exported by real ffmpeg', () => {
  const bin = ffmpegPath as string
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-export-e2e-'))
  const source = path.join(tmpDir, 'source.mp4')
  const recordingFile = path.join(tmpDir, 'take.webm')
  let recording: Float64Array

  afterAll(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  const run = (args: string[]) => {
    const result = spawnSync(bin, ['-y', '-v', 'error', ...args], { maxBuffer: 1 << 26 })
    expect(result.status, result.stderr?.toString()).toBe(0)
    return result.stdout
  }
  const decode = (file: string) => {
    const out = run(['-i', file, '-map', '0:a', '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'])
    const pcm = new Float64Array(out.length / 2)
    for (let i = 0; i < pcm.length; i++) pcm[i] = out.readInt16LE(i * 2) / 32768
    return pcm
  }
  const ready = () => {
    if (recording) return
    // 10 s silent test source; a 10 s recording sweeping 200 Hz to 2000 Hz (f = 200 + 180 t), encoded as the app records.
    run(['-f', 'lavfi', '-i', `color=gray:size=${W}x${H}:rate=${FPS}:duration=10`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source])
    run(['-f', 'lavfi', '-i', `aevalsrc=0.5*sin(2*PI*(200*t+90*t*t)):s=${RATE}:d=10`, '-c:a', 'libopus', recordingFile])
    recording = decode(recordingFile)
  }
  /** The recording's own frequency around recording time r. */
  const recordingFrequency = (r: number) => frequency(recording, r - 0.01, r + 0.01)

  async function exportTake(
    name: string,
    voiceClips: VoiceClip[],
    annotations: { startTime: number; freezeDuration: number; toolType?: string }[] = [],
    takeFile = recordingFile,
  ) {
    ready()
    const clip = { start: 0, end: 10 }
    const aligned = alignVoiceToCarriers(annotations, voiceClips, FPS)
    const { segments, frameCount } = buildOutputTimeline(clip, withVoiceFreezes(annotations, aligned, FPS), FPS, undefined, FPS)
    const placements = placeVoice(segments, clip, aligned, FPS)
    const data = fs.readFileSync(takeFile)
    const blob = { arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) } as unknown as Blob
    const mix = await buildVoiceMix(placements, 'low', (key) => (key === TAKE ? blob : undefined))
    expect(mix).toBeDefined()
    if (!mix) throw new Error('no voice mix')
    const output = path.join(tmpDir, `${name}.mp4`)
    const started = await startClipEncodeJob(
      { outputPath: output, sourcePath: source, width: W, height: H, fps: FPS, frameCount, quality: 'low', segments, voice: mix },
      false,
      FPS,
    )
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error(started.error)
    const result = await runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
    expect(result, result.error).toEqual({ success: true })
    const pcm = decode(output)
    expect(Math.abs(pcm.length / RATE - frameCount / FPS)).toBeLessThanOrEqual(1 / FPS)
    return { pcm, placements, mix }
  }

  /** At each seam of a take's span: no dip, no dropout, no click, and the sweep carries on where it was. */
  function expectSeamless(pcm: Float64Array, run: { offset: number; outStart: number; duration: number }, seams: number[]) {
    const end = run.outStart + run.duration
    const overall = rms(pcm, run.outStart + 0.1, run.duration - 0.2)
    expect(overall).toBeGreaterThan(0.1)
    const near = (i: number) => seams.some((s) => Math.abs(i / RATE - s) <= 0.1)
    let normalStep = 0
    for (let i = Math.round((run.outStart + 0.05) * RATE); i < Math.round((end - 0.05) * RATE); i++) {
      if (!near(i)) normalStep = Math.max(normalStep, Math.abs(pcm[i] - pcm[i - 1]))
    }
    for (const seam of seams) {
      for (let t = seam - 0.05; t <= seam + 0.045 + 1e-9; t += 0.0025) {
        expect(rms(pcm, t, 0.005), `RMS at ${t.toFixed(4)} s`).toBeGreaterThan(overall * 0.5)
      }
      let zeros = 0
      let longestZeros = 0
      let biggestStep = 0
      for (let i = Math.round((seam - 0.05) * RATE); i <= Math.round((seam + 0.05) * RATE); i++) {
        zeros = pcm[i] === 0 ? zeros + 1 : 0
        longestZeros = Math.max(longestZeros, zeros)
        biggestStep = Math.max(biggestStep, Math.abs(pcm[i] - pcm[i - 1]))
      }
      expect(longestZeros, `zero run at seam ${seam.toFixed(4)}`).toBeLessThanOrEqual(2)
      expect(biggestStep, `step at seam ${seam.toFixed(4)}`).toBeLessThanOrEqual(normalStep * 4)
      const before = frequency(pcm, seam - 0.012, seam - 0.002)
      const after = frequency(pcm, seam + 0.002, seam + 0.012)
      const expected = recordingFrequency(run.offset + seam - run.outStart)
      expect(Math.abs(after / before - 1), `frequency ${before.toFixed(1)} -> ${after.toFixed(1)} Hz at seam ${seam.toFixed(4)}`).toBeLessThan(0.03)
      expect(Math.abs(before / expected - 1)).toBeLessThan(0.02)
      expect(Math.abs(after / expected - 1)).toBeLessThan(0.02)
    }
  }

  /** Output t plays recording time r: the sweep's frequency there matches the recording's within 2%. */
  function expectPlays(pcm: Float64Array, t: number, r: number) {
    const out = frequency(pcm, t - 0.01, t + 0.01)
    const expected = recordingFrequency(r)
    expect(Math.abs(expected / (200 + 180 * r) - 1)).toBeLessThan(0.02)
    expect(Math.abs(out / expected - 1), `${out.toFixed(1)} Hz at output ${t} s, recording ${r} s is ${expected.toFixed(1)} Hz`).toBeLessThan(0.02)
  }

  /** The output span the take's pieces cover, taken from the placements so the audio checks do not rely on the mix having joined them. */
  const spanOf = (placements: { offset: number; outStart: number; duration: number }[]) => ({
    offset: placements[0].offset,
    outStart: placements[0].outStart,
    duration: placements.reduce((sum, p) => sum + p.duration, 0),
  })

  it('plays an unedited take on frame 0 as one run: no dip at output 3 and 6, recording 7 at output 7', async () => {
    const { pcm, placements, mix } = await exportTake('frame0', pieces(0))
    const outStarts = placements.map((p) => p.outStart)
    ;[0, 3, 3 + T(90)].forEach((t, i) => expect(outStarts[i]).toBeCloseTo(t, 9))
    expectSeamless(pcm, spanOf(placements), [3, 3 + T(90)])
    expectPlays(pcm, 7, 7)
    expect(mix.tracks).toHaveLength(1)
  }, 60_000)

  it('plays an unedited take with seams off the frame start as one run', async () => {
    const { pcm, placements, mix } = await exportTake('frame30', pieces(30))
    const span = spanOf(placements)
    expect(span.outStart).toBeCloseTo(T(30), 9)
    expectSeamless(pcm, span, [placements[1].outStart, placements[2].outStart])
    expectPlays(pcm, span.outStart + 7, 7)
    expect(mix.tracks).toHaveLength(1)
  }, 60_000)

  it('keeps a take with a drawn-on pause shorter than its hold as one run', async () => {
    const drawn = [{ startTime: frameStart(30, FPS), freezeDuration: 1, toolType: 'freeze' }]
    const { pcm, placements, mix } = await exportTake('drawn', pieces(30), drawn)
    const span = spanOf(placements)
    expect(span.outStart).toBeCloseTo(frameStart(30, FPS), 9)
    expectSeamless(pcm, span, [placements[1].outStart, placements[2].outStart])
    expectPlays(pcm, span.outStart + 7, 7)
    expect(mix.tracks).toHaveLength(1)
  }, 60_000)

  // The brief's "freeze at 4.0" is output 4.0: 1 s into the playing piece, which on frame 0 is source 1.0.
  it('starts the last piece after its hold when a 1 s freeze sits inside the playing piece', async () => {
    const freeze = [{ startTime: frameStart(30, FPS), freezeDuration: 1, toolType: 'freeze' }]
    const { pcm, placements, mix } = await exportTake('freeze-inside', pieces(0), freeze)
    expect(placements[2].outStart).toBeCloseTo(7, 3)
    expectPlays(pcm, 7.5, 6.5)
    expect(mix.tracks).toHaveLength(2)
  }, 60_000)

  // A browser recording's timestamps are rounded to the millisecond and run a few ms off its samples; here they run 0.2% slow.
  it('fades out the run a longer freeze on a stop frame cuts short, whatever the recording\'s timestamps', async () => {
    ready()
    const lagging = path.join(tmpDir, 'lagging.webm')
    run(['-f', 'lavfi', '-i', `aevalsrc=0.5*sin(2*PI*(200*t+90*t*t)):s=${RATE}:d=10`, '-af', 'asetnsamples=n=960,asetpts=N/SR/TB*0.998', '-c:a', 'libopus', lagging])
    const longer = [{ startTime: frameStart(30, FPS), freezeDuration: 4, toolType: 'freeze' }]
    const { pcm, placements, mix } = await exportTake('longer-freeze', pieces(30), longer, lagging)
    expect(mix.tracks).toHaveLength(2)
    const first = mix.tracks.find((t) => t.offset === 0)!
    expect(first.outStart).toBeCloseTo(frameStart(30, FPS), 9)
    expect(first.duration).toBeCloseTo(3, 9)
    expect(placements[1].outStart).toBeCloseTo(frameStart(30, FPS) + 4, 9)
    const end = first.outStart + first.duration
    let normalStep = 0
    for (let i = Math.round((end - 0.1) * RATE); i < Math.round((end - 0.01) * RATE); i++) normalStep = Math.max(normalStep, Math.abs(pcm[i] - pcm[i - 1]))
    expect(normalStep).toBeGreaterThan(0.02)
    let cutStep = 0
    for (let i = Math.round((end - 0.005) * RATE); i <= Math.round((end + 0.005) * RATE); i++) cutStep = Math.max(cutStep, Math.abs(pcm[i] - pcm[i - 1]))
    expect(cutStep, `step at the run's end ${end.toFixed(4)} s`).toBeLessThanOrEqual(normalStep)
    expect(rms(pcm, end - 0.001, 0.001)).toBeLessThan(rms(pcm, end - 0.02, 0.01) * 0.35)
    expect(rms(pcm, end + 0.01, 0.5)).toBeLessThan(0.01)
  }, 60_000)
})
