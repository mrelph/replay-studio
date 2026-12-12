import { describe, it, expect, afterAll } from 'vitest'
import { spawnSync } from 'child_process'
import fs from 'fs'
import fsp from 'fs/promises'
import os from 'os'
import path from 'path'
import { duckVolumeExpr, validateVoiceMix, voiceFilterParts, MAX_VOICE_BYTES } from './voiceMix'
import { buildClipEncodeFilterGraph, runClipEncodeJob, startClipEncodeJob, validateClipEncodeOptions } from './clipExport'
import { getFfmpegBinaryPath } from './ffmpegExport'
import type { ClipEncodeStartOptions, OutputSegment, VoiceMix } from '../src/types/clip'

/** Evaluates the subset of ffmpeg's expression language duckVolumeExpr uses (numbers, t, + - * /, min, clip). */
function evalExpr(expr: string, t: number): number {
  const tokens = expr.match(/\d+(\.\d+)?|[a-z]+|[-+*/(),]/g) ?? []
  let pos = 0
  const peek = () => tokens[pos]
  const take = (expected?: string) => {
    const token = tokens[pos++]
    if (expected !== undefined && token !== expected) throw new Error(`expected ${expected}, got ${token}`)
    return token
  }
  const sum = (): number => {
    let value = product()
    while (peek() === '+' || peek() === '-') value = take() === '+' ? value + product() : value - product()
    return value
  }
  const product = (): number => {
    let value = factor()
    while (peek() === '*' || peek() === '/') value = take() === '*' ? value * factor() : value / factor()
    return value
  }
  const factor = (): number => {
    const token = take()
    if (token === '-') return -factor()
    if (token === '(') {
      const value = sum()
      take(')')
      return value
    }
    if (token === 't') return t
    if (token === 'min' || token === 'clip') {
      take('(')
      const args = [sum()]
      while (peek() === ',') {
        take(',')
        args.push(sum())
      }
      take(')')
      return token === 'min' ? Math.min(...args) : Math.min(Math.max(args[0], args[1]), args[2])
    }
    return Number(token)
  }
  const value = sum()
  if (pos !== tokens.length) throw new Error(`trailing tokens in ${expr}`)
  return value
}

describe('duckVolumeExpr', () => {
  const expr = duckVolumeExpr([{ start: 2, end: 3 }, { start: 5, end: 6 }], 0.25)

  it('is 1 outside the windows and the duck gain in their middle', () => {
    expect(evalExpr(expr, 1)).toBeCloseTo(1, 9)
    expect(evalExpr(expr, 4)).toBeCloseTo(1, 9)
    expect(evalExpr(expr, 7)).toBeCloseTo(1, 9)
    expect(evalExpr(expr, 2.5)).toBeCloseTo(0.25, 9)
    expect(evalExpr(expr, 5.5)).toBeCloseTo(0.25, 9)
  })

  it('ramps linearly over 0.15 s inside each edge', () => {
    expect(evalExpr(expr, 2.075)).toBeCloseTo(0.625, 9)
    expect(evalExpr(expr, 2.925)).toBeCloseTo(0.625, 9)
    expect(evalExpr(expr, 2.15)).toBeCloseTo(0.25, 9)
    expect(evalExpr(expr, 2)).toBeCloseTo(1, 9)
  })

  it('is constant 1 with no windows', () => {
    expect(duckVolumeExpr([], 0.25)).toBe('1')
  })
})

const r1 = (recording: number, outStart: number, duration: number) => ({ recording, offset: 0, outStart, duration, exact: false })
const run = (recording: number, offset: number, outStart: number, duration: number) => ({ recording, offset, outStart, duration, exact: true })

describe('voiceFilterParts', () => {
  it('ducks the base, delays each track in ms and mixes without normalizing', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [2, 3],
      tracks: [r1(0, 2, 1), r1(1, 4.5, 0.8)],
      duckWindows: [{ start: 2, end: 3 }],
      duckGain: 0.25,
      totalDuration: 6,
    })
    expect(parts[0]).toMatch(/^\[abase\]volume=volume='1-0\.75\*min\(1\\,.*':eval=frame\[abase_duck\]$/)
    expect(parts[1]).toBe('[2:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,atrim=duration=1,adelay=delays=2000:all=1[voice0]')
    expect(parts[2]).toContain('[3:a]')
    expect(parts[2]).toContain('adelay=delays=4500:all=1')
    expect(parts[3]).toBe('[abase_duck][voice0][voice1]amix=inputs=3:normalize=0:duration=first[aout]')
  })

  it('leaves the base alone with no duck windows', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [1], tracks: [r1(0, 0, 1)], duckWindows: [], duckGain: 0.25, totalDuration: 6,
    })
    expect(parts).toHaveLength(2)
    expect(parts[1]).toBe('[abase][voice0]amix=inputs=2:normalize=0:duration=first[aout]')
  })

  it('cuts and places an exact track to the sample, with short fades', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [2], tracks: [run(0, 1.25, 2.5, 3)], duckWindows: [], duckGain: 0.25, totalDuration: 10,
    })
    expect(parts[0]).toBe(
      '[2:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,atrim=start_sample=60000:end_sample=204000,' +
        'asetpts=N/SR/TB,afade=t=in:d=0.005,afade=t=out:st=2.995:d=0.005,adelay=delays=120000S:all=1[voice0]'
    )
  })

  it('times an exact track\'s fades by its samples, not the recording\'s timestamps', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [1], tracks: [run(0, 0, 0, 1.643)], duckWindows: [], duckGain: 0.25, totalDuration: 10,
    })
    expect(parts[0]).toContain('atrim=start_sample=0:end_sample=78864,asetpts=N/SR/TB,afade=t=in:d=0.005,afade=t=out:st=1.638:d=0.005,')
  })

  it('rounds sample positions and cuts an exact track at the output end', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [1], tracks: [run(0, 0.10001, 9.00001, 3)], duckWindows: [], duckGain: 0.25, totalDuration: 10,
    })
    expect(parts[0]).toContain('atrim=start_sample=4800:end_sample=52800,')
    expect(parts[0]).toContain('afade=t=out:st=0.99499:d=0.005,adelay=delays=432000S:all=1')
  })

  it('prints sample positions at the 86400 s limit as plain integers', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [1], tracks: [run(0, 86400, 86399, 1)], duckWindows: [], duckGain: 0.25, totalDuration: 86400,
    })
    expect(parts[0]).toContain('atrim=start_sample=4147200000:end_sample=4147248000,')
    expect(parts[0]).toContain('adelay=delays=4147152000S:all=1')
  })

  it('splits a recording used by two tracks and reads one used once directly', () => {
    const parts = voiceFilterParts('abase', 'aout', {
      recordingInputs: [2, 3],
      tracks: [run(0, 0, 0, 2), r1(1, 1, 1), run(0, 3, 4, 1)],
      duckWindows: [],
      duckGain: 0.25,
      totalDuration: 10,
    })
    expect(parts.filter((p) => p.includes('asplit'))).toEqual(['[2:a]asplit=2[vrec0_0][vrec0_1]'])
    expect(parts.find((p) => p.endsWith('[voice0]'))).toMatch(/^\[vrec0_0\]aresample/)
    expect(parts.find((p) => p.endsWith('[voice1]'))).toMatch(/^\[3:a\]aresample/)
    expect(parts.find((p) => p.endsWith('[voice2]'))).toMatch(/^\[vrec0_1\]aresample/)
    expect(parts[parts.length - 1]).toBe('[abase][voice0][voice1][voice2]amix=inputs=4:normalize=0:duration=first[aout]')
  })
})

describe('validateVoiceMix', () => {
  const track = (outStart = 0, duration = 1, recording = 0, offset = 0, exact = false) => ({ recording, offset, outStart, duration, exact })
  const one = new Uint8Array([1])
  const mix = (over: Partial<Record<string, unknown>> = {}) => ({ recordings: [one], tracks: [track()], duckWindows: [], duckGain: 0.25, ...over })

  it('accepts Uint8Array and Buffer data', () => {
    expect(validateVoiceMix(mix())).toBeNull()
    expect(validateVoiceMix(mix({ recordings: [Buffer.from([1, 2])] }))).toBeNull()
  })

  it('refuses bad shapes and numbers', () => {
    expect(validateVoiceMix(null)).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ recordings: [] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ recordings: [[1]] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ recordings: [new Uint8Array(0)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(-1)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, Number.NaN)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 0)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [{ ...track(), exact: 'yes' }] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ duckWindows: [{ start: 3, end: 2 }] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ duckWindows: [{ start: 0, end: 86400 }] }))).toBeNull()
    expect(validateVoiceMix(mix({ duckWindows: [{ start: 0, end: 86401 }] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ duckWindows: [{ start: 86401, end: 86402 }] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ duckGain: 1.5 }))).not.toBeNull()
    expect(validateVoiceMix(mix({ duckGain: Number.POSITIVE_INFINITY }))).not.toBeNull()
  })

  it('refuses a track whose recording is not an index into recordings', () => {
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 1)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, -1)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0.5)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [{ ...track(), recording: '0' }] }))).not.toBeNull()
  })

  it('refuses a negative or non-finite offset', () => {
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0, -0.1, true)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0, Number.POSITIVE_INFINITY, true)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0, 2.5, true)] }))).toBeNull()
  })

  it('refuses an offset, outStart or duration above 86400 s', () => {
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0, 86400, true)] }))).toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0, 86400.5, true)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(86401, 1)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 86401)] }))).not.toBeNull()
    expect(validateVoiceMix(mix({ tracks: [track(0, 1, 0, 1e300, true)] }))).not.toBeNull()
  })

  it('allows 40 recordings with 400 tracks and refuses 41 recordings or 401 tracks', () => {
    const recordings = (n: number) => Array.from({ length: n }, () => one)
    const tracks = (n: number, r: number) => Array.from({ length: n }, (_, i) => track(0, 1, i % r))
    expect(validateVoiceMix(mix({ recordings: recordings(40), tracks: tracks(400, 40) }))).toBeNull()
    expect(validateVoiceMix(mix({ recordings: recordings(41), tracks: tracks(41, 41) }))).toMatch(/max 40/)
    expect(validateVoiceMix(mix({ recordings: recordings(40), tracks: tracks(401, 40) }))).toMatch(/max 400/)
  })

  it('allows 400 duck windows and refuses 401', () => {
    const windows = (n: number) => Array.from({ length: n }, (_, i) => ({ start: i, end: i + 0.5 }))
    expect(validateVoiceMix(mix({ duckWindows: windows(400) }))).toBeNull()
    expect(validateVoiceMix(mix({ duckWindows: windows(401) }))).not.toBeNull()
  })

  it('refuses more than 64 MB of audio summed over the recordings', () => {
    const half = new Uint8Array(MAX_VOICE_BYTES / 2)
    expect(validateVoiceMix(mix({ recordings: [half, half], tracks: [track(0, 1, 0), track(0, 1, 1)] }))).toBeNull()
    expect(validateVoiceMix(mix({ recordings: [half, half, one], tracks: [track(0, 1, 0)] }))).toMatch(/64 MB/)
  })

  it('is applied by validateClipEncodeOptions, and voice is refused for GIF', () => {
    const options: ClipEncodeStartOptions = {
      outputPath: '/o.mp4', sourcePath: '/s.mp4', width: 64, height: 36, fps: 30, frameCount: 30, quality: 'high',
      segments: [{ kind: 'play', srcStart: 0, srcEnd: 1 }],
    }
    expect(validateClipEncodeOptions({ ...options, voice: mix() as VoiceMix })).toBeNull()
    expect(validateClipEncodeOptions({ ...options, voice: mix({ duckGain: -1 }) as VoiceMix })).not.toBeNull()
    expect(validateClipEncodeOptions({ ...options, format: 'gif', fps: 15, frameCount: 15, voice: mix() as VoiceMix })).not.toBeNull()
  })
})

describe('buildClipEncodeFilterGraph with voice', () => {
  const base = {
    outputPath: '/exports/clip.mp4',
    sourcePath: '/videos/game.mp4',
    fps: 30,
    frameCount: 120,
    quality: 'high' as const,
    segments: [{ kind: 'play', srcStart: 0, srcEnd: 4 }] as OutputSegment[],
    magnifiers: [],
  }
  const voice = {
    paths: ['/tmp/job/voice-0.webm', '/tmp/job/voice-1.webm'],
    tracks: [r1(0, 1, 1), r1(1, 2.25, 0.5)],
    duckWindows: [{ start: 1, end: 2 }],
    duckGain: 0.25,
  }
  const filterOf = (args: string[]) => args[args.indexOf('-filter_complex') + 1]

  it('adds one -i per track after the overlay input and mixes them into [aout]', () => {
    const args = buildClipEncodeFilterGraph({ ...base, hasAudio: true, overlayConcatListPath: '/tmp/job/list.txt', voice })
    const inputs = args.flatMap((arg, i) => (arg === '-i' ? [args[i + 1]] : []))
    expect(inputs).toEqual(['/videos/game.mp4', '/tmp/job/list.txt', ...voice.paths])
    const filter = filterOf(args)
    expect(filter).toContain('concat=n=1:v=0:a=1[abase]')
    expect(filter).toContain('[2:a]aresample=48000')
    expect(filter).toContain('[3:a]aresample=48000')
    expect(filter).toContain('adelay=delays=1000:all=1')
    expect(filter).toContain('adelay=delays=2250:all=1')
    expect(filter).toContain('amix=inputs=3:normalize=0:duration=first[aout]')
    expect(args.slice(args.indexOf('-map'), args.indexOf('-map') + 4)).toEqual(['-map', '[vout]', '-map', '[aout]'])
  })

  it('passes a recording used by two tracks once', () => {
    const take = { ...voice, paths: ['/tmp/job/voice-0.webm'], tracks: [run(0, 0, 0, 1), run(0, 2, 2, 1)] }
    const args = buildClipEncodeFilterGraph({ ...base, hasAudio: true, voice: take })
    expect(args.filter((arg) => arg === '/tmp/job/voice-0.webm')).toHaveLength(1)
    expect(filterOf(args)).toContain('[1:a]asplit=2[vrec0_0][vrec0_1]')
    expect(filterOf(args)).toContain('amix=inputs=3:normalize=0:duration=first[aout]')
  })

  it('numbers voice inputs from 1 without an overlay', () => {
    const filter = filterOf(buildClipEncodeFilterGraph({ ...base, hasAudio: true, voice }))
    expect(filter).toContain('[1:a]aresample')
    expect(filter).toContain('[2:a]aresample')
  })

  it('gives a source with no audio silent segments under the voice', () => {
    const args = buildClipEncodeFilterGraph({ ...base, hasAudio: false, voice })
    const filter = filterOf(args)
    expect(filter).not.toContain('[0:a]')
    expect(filter).toContain('anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=')
    expect(args).toContain('[aout]')
    expect(args).toContain('aac')
  })

  it('forceAudio alone gives a silent track; GIF never has audio', () => {
    const forced = buildClipEncodeFilterGraph({ ...base, hasAudio: false, forceAudio: true })
    expect(filterOf(forced)).toContain('anullsrc')
    expect(filterOf(forced)).toContain('concat=n=1:v=0:a=1[aout]')
    expect(forced).toContain('[aout]')
    const gif = buildClipEncodeFilterGraph({ ...base, fps: 15, frameCount: 60, format: 'gif', hasAudio: true, forceAudio: true })
    expect(gif).not.toContain('[aout]')
  })

  it('is unchanged with neither voice nor forceAudio', () => {
    const plain = buildClipEncodeFilterGraph({ ...base, hasAudio: true })
    expect(buildClipEncodeFilterGraph({ ...base, hasAudio: true, forceAudio: false })).toEqual(plain)
    expect(buildClipEncodeFilterGraph({ ...base, hasAudio: true, voice: undefined })).toEqual(plain)
  })
})

// ---------------------------------------------------------------------------
// End-to-end with real ffmpeg (skipped when the binary is missing).
// ---------------------------------------------------------------------------

function resolveFfmpegForTest(): string | null {
  try {
    const candidate = getFfmpegBinaryPath()
    if (spawnSync(candidate, ['-version']).status === 0) return candidate
  } catch {
    // fall through to system ffmpeg
  }
  return spawnSync('ffmpeg', ['-version']).status === 0 ? 'ffmpeg' : null
}

const ffmpegPath = resolveFfmpegForTest()
const describeIfFfmpeg = ffmpegPath ? describe : describe.skip
const RATE = 48000

/** Amplitude of `freq` in samples [from, from + n) (Goertzel). */
function toneAmplitude(samples: Float64Array, from: number, n: number, freq: number): number {
  const coeff = 2 * Math.cos((2 * Math.PI * freq) / RATE)
  let s1 = 0
  let s2 = 0
  for (let i = from; i < from + n; i++) {
    const s0 = samples[i] + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  return (2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2))) / n
}

describeIfFfmpeg('voice mixed by real ffmpeg', () => {
  const bin = ffmpegPath as string
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-mix-e2e-'))
  const W = 160
  const H = 90
  const FPS = 30
  const WINDOW = 0.25
  const HOP = 0.05

  afterAll(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  const generate = (args: string[]) => {
    const result = spawnSync(bin, ['-y', '-v', 'error', ...args])
    expect(result.status, result.stderr?.toString()).toBe(0)
  }
  const toneSource = path.join(tmpDir, 'tone.mp4')
  const silentSource = path.join(tmpDir, 'silent.mp4')
  const voiceFile = path.join(tmpDir, 'voice.webm')
  const ready = () => {
    if (fs.existsSync(voiceFile)) return
    generate([
      '-f', 'lavfi', '-i', `color=gray:size=${W}x${H}:rate=${FPS}:duration=6`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', toneSource,
    ])
    generate(['-f', 'lavfi', '-i', `color=gray:size=${W}x${H}:rate=${FPS}:duration=6`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silentSource])
    generate(['-f', 'lavfi', '-i', 'sine=frequency=1000:duration=1', '-c:a', 'libopus', voiceFile])
  }

  async function encode(name: string, sourcePath: string, segments: OutputSegment[], voice: VoiceMix, frameCount: number, gameGain?: number) {
    const output = path.join(tmpDir, `${name}.mp4`)
    const started = await startClipEncodeJob(
      { outputPath: output, sourcePath, width: W, height: H, fps: FPS, frameCount, quality: 'low', segments, voice, gameGain },
      sourcePath === toneSource,
      FPS
    )
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error(started.error)
    const result = await runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
    expect(result, result.error).toEqual({ success: true })
    const audio = spawnSync(bin, ['-v', 'error', '-i', output, '-map', '0:a', '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 26 })
    expect(audio.status).toBe(0)
    const pcm = new Float64Array(audio.stdout.length / 2)
    for (let i = 0; i < pcm.length; i++) pcm[i] = audio.stdout.readInt16LE(i * 2) / 32768
    const video = spawnSync(bin, ['-v', 'error', '-i', output, '-map', '0:v', '-vf', 'scale=2:2', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 })
    expect(video.status).toBe(0)
    expect(video.stdout.length / 4).toBe(frameCount)
    expect(Math.abs(pcm.length / RATE - frameCount / FPS)).toBeLessThanOrEqual(1 / FPS)
    return pcm
  }

  /** Amplitude of `freq` in every 0.25 s window, stepping 0.05 s: [start time, amplitude]. */
  function scan(pcm: Float64Array, freq: number): [number, number][] {
    const n = Math.round(WINDOW * RATE)
    const out: [number, number][] = []
    for (let start = 0; start + n <= pcm.length; start += Math.round(HOP * RATE)) out.push([start / RATE, toneAmplitude(pcm, start, n, freq)])
    return out
  }

  /** 1000 Hz is clearly present in every window inside [from, to] and absent from every window clear of it (±0.1 s). */
  function expectVoiceOnlyIn(pcm: Float64Array, from: number, to: number) {
    const windows = scan(pcm, 1000)
    const inside = windows.filter(([t]) => t >= from + 0.1 - 1e-9 && t + WINDOW <= to - 0.1 + 1e-9)
    const outside = windows.filter(([t]) => t + WINDOW <= from - 0.1 + 1e-9 || t >= to + 0.1 - 1e-9)
    expect(inside.length).toBeGreaterThan(0)
    expect(outside.length).toBeGreaterThan(0)
    const peak = Math.max(...inside.map(([, a]) => a))
    expect(peak).toBeGreaterThan(0.02)
    for (const [t, a] of inside) expect(a, `1000 Hz at ${t.toFixed(2)} s`).toBeGreaterThan(peak * 0.5)
    for (const [t, a] of outside) expect(a, `1000 Hz at ${t.toFixed(2)} s`).toBeLessThan(peak * 0.05)
  }

  const voiceMix = (outStart: number, duck: boolean): VoiceMix => ({
    recordings: [fs.readFileSync(voiceFile)],
    tracks: [{ recording: 0, offset: 0, outStart, duration: 1, exact: false }],
    duckWindows: duck ? [{ start: outStart, end: outStart + 1 }] : [],
    duckGain: 0.25,
  })

  it('(a) mixes a playing voice at output 2 s and ducks the source under it', async () => {
    ready()
    const pcm = await encode('playing', toneSource, [{ kind: 'play', srcStart: 0, srcEnd: 6 }], voiceMix(2, true), 6 * FPS)
    expectVoiceOnlyIn(pcm, 2, 3)
    const tone = scan(pcm, 440)
    const mean = (rows: [number, number][]) => rows.reduce((sum, [, a]) => sum + a, 0) / rows.length
    const outside = mean(tone.filter(([t]) => t >= 0.25 && t + WINDOW <= 1.75))
    const ducked = mean(tone.filter(([t]) => t >= 2.15 && t + WINDOW <= 2.85))
    expect(outside).toBeGreaterThan(0.02)
    expect(ducked / outside).toBeGreaterThan(0.25 * 0.7)
    expect(ducked / outside).toBeLessThan(0.25 * 1.3)
  }, 60_000)

  it('applies independent volume levels and still ducks game audio under narration', async () => {
    ready()
    const segments: OutputSegment[] = [{ kind: 'play', srcStart: 0, srcEnd: 6 }]
    const original = await encode('mix-original', toneSource, segments, voiceMix(2, true), 6 * FPS)
    const adjusted = await encode('mix-adjusted', toneSource, segments, { ...voiceMix(2, true), narrationGain: 0.5 }, 6 * FPS, 0.3)
    const ratio = (freq: number, time: number) => {
      const amplitude = (pcm: Float64Array) => toneAmplitude(pcm, Math.round(time * RATE), Math.round(WINDOW * RATE), freq)
      return amplitude(adjusted) / amplitude(original)
    }
    expect(ratio(440, 1)).toBeCloseTo(0.3, 1)
    expect(ratio(440, 2.25)).toBeCloseTo(0.3, 1)
    expect(ratio(1000, 2.25)).toBeCloseTo(0.5, 1)
  }, 60_000)

  it('(b) plays a frozen voice over its 2 s hold, over silence', async () => {
    ready()
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 2 },
      { kind: 'hold', srcTime: 2, duration: 2 },
      { kind: 'play', srcStart: 2, srcEnd: 4 },
    ]
    const pcm = await encode('frozen', toneSource, segments, voiceMix(2, false), 6 * FPS)
    expectVoiceOnlyIn(pcm, 2, 3)
    for (const [t, a] of scan(pcm, 440)) {
      if (t >= 2.1 && t + WINDOW <= 3.9) expect(a, `440 Hz during the hold at ${t.toFixed(2)} s`).toBeLessThan(0.005)
    }
  }, 60_000)

  it('(d) plays two exact runs of one recording, each only where placed', async () => {
    ready()
    const mix: VoiceMix = {
      recordings: [fs.readFileSync(voiceFile)],
      tracks: [{ recording: 0, offset: 0, outStart: 1, duration: 0.5, exact: true }, { recording: 0, offset: 0.5, outStart: 3.5, duration: 0.5, exact: true }],
      duckWindows: [{ start: 1, end: 1.5 }, { start: 3.5, end: 4 }],
      duckGain: 0.25,
    }
    const pcm = await encode('take-runs', silentSource, [{ kind: 'play', srcStart: 0, srcEnd: 6 }], mix, 6 * FPS)
    const windows = scan(pcm, 1000)
    const at = (t: number) => windows.find(([start]) => Math.abs(start - t) < 1e-6)![1]
    const peak = Math.max(...windows.map(([, a]) => a))
    expect(peak).toBeGreaterThan(0.02)
    expect(at(1.1)).toBeGreaterThan(peak * 0.5)
    expect(at(3.6)).toBeGreaterThan(peak * 0.5)
    for (const t of [0.4, 2, 2.9, 4.5, 5.5]) expect(at(t), `1000 Hz at ${t} s`).toBeLessThan(peak * 0.05)
  }, 60_000)

  // The renderer joins the pieces (src/export/voiceMix.test.ts 'seams off the frame start'); tsconfig.node.json does not
  // take renderer modules, so this sends the mix it produces for that take: one exact run.
  it('(e) plays a joined three-piece take with seams off the frame start with no dip at the seams', async () => {
    ready()
    const toneFile = path.join(tmpDir, 'tone4.webm')
    generate(['-f', 'lavfi', '-i', 'sine=frequency=1000:duration=4', '-c:a', 'libopus', toneFile])
    // Pieces of 1 s placed at timeForFrame(30) = (30 + 0.001) / 30, then at frameStart 2 and 3 (a drawn-on pause).
    const first = (30 + 0.001) / FPS
    const mix: VoiceMix = {
      recordings: [fs.readFileSync(toneFile)],
      tracks: [{ recording: 0, offset: 0, outStart: first, duration: 3, exact: true }],
      duckWindows: [{ start: first, end: first + 3 }],
      duckGain: 0.25,
    }
    const pcm = await encode('take-seams', silentSource, [{ kind: 'play', srcStart: 0, srcEnd: 6 }], mix, 6 * FPS)
    const rms = (from: number, seconds: number) => {
      const a = Math.round(from * RATE)
      const n = Math.round(seconds * RATE)
      let sum = 0
      for (let i = a; i < a + n; i++) sum += pcm[i] * pcm[i]
      return Math.sqrt(sum / n)
    }
    const tone = rms(1.3, 0.5)
    expect(tone).toBeGreaterThan(0.02)
    for (const seam of [first + 1, first + 2]) {
      for (let t = seam - 0.05; t <= seam + 0.045; t += 0.0025) expect(rms(t, 0.005), `RMS at ${t.toFixed(4)} s`).toBeGreaterThan(tone * 0.5)
    }
  }, 60_000)

  it('(c) gives a source with no audio an audio stream carrying the voice', async () => {
    ready()
    const pcm = await encode('voice-over-silence', silentSource, [{ kind: 'play', srcStart: 0, srcEnd: 6 }], voiceMix(1, true), 6 * FPS)
    expectVoiceOnlyIn(pcm, 1, 2)
  }, 60_000)
})
