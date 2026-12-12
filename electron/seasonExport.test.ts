import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import ffmpeg from 'ffmpeg-static'
import { expect, test } from 'vitest'
import { encodeSeasonReel, validSeasonReelRequest, verifyAssembledFrames } from './seasonExport'
import type { SeasonReelRequest } from '../src/types/seasonExport'

const run = promisify(execFile)

test.runIf(!!ffmpeg)('checks the actual MP4 when stream-copy progress omits frames and rejects a short reel', async () => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'replay-test-frame-count-'))
  try {
    const file = path.join(directory, 'reel.mp4')
    await run(ffmpeg!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:r=30',
      '-frames:v', '12', '-c:v', 'libx264', file])
    const { signal } = new AbortController()
    await expect(verifyAssembledFrames(ffmpeg!, file, 12, 0, signal)).resolves.toBeUndefined()
    await expect(verifyAssembledFrames(ffmpeg!, file, 13, 11, signal)).rejects.toThrow('12 of 13')
  } finally {
    await fsp.rm(directory, { recursive: true, force: true })
  }
})

test.runIf(!!ffmpeg)('exports mixed footage with stereo audio, an animated intro and ordered chapters', async () => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'replay-test-season-'))
  const encode = (...args: string[]) => run(ffmpeg!, ['-v', 'error', ...args])
  try {
    const first = path.join(directory, 'Rink A.mp4')
    const second = path.join(directory, "Rink B's replay.mov")
    const intro = path.join(directory, 'intro.png')
    const output = path.join(directory, 'Season.mp4')
    await Promise.all([
      encode('-f', 'lavfi', '-i', 'color=red:s=320x180:r=25',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
        '-t', '2', '-c:v', 'libx264', '-c:a', 'aac', first),
      encode('-f', 'lavfi', '-i', 'color=blue:s=168x296:r=24',
        '-t', '2', '-c:v', 'libx265', '-x265-params', 'pools=1:frame-threads=1', '-tag:v', 'hvc1', second),
      encode('-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=1', '-frames:v', '1', '-threads:v', '1', intro),
    ])
    const request: SeasonReelRequest = {
      id: 'valid-id', title: 'Season highlights', transitions: 'dip',
      introPng: new Uint8Array(await fsp.readFile(intro)),
      clips: [
        { videoPath: first, start: 0.2, end: 1.2, title: 'vs Rink A' },
        { videoPath: second, start: 0.25, end: 1.75, title: 'vs Rink B' },
      ],
    }
    expect(validSeasonReelRequest(request)).toBe(true)
    expect(validSeasonReelRequest({ ...request, introPng: new Uint8Array([0]) })).toBe(false)
    const updates: number[] = []
    const result = await encodeSeasonReel(request, output, ffmpeg!, new AbortController().signal, (event) => updates.push(event.percent))
    expect(result).toEqual({ status: 'saved', path: output, starts: [2, 3] })
    expect(updates[updates.length - 1]).toBe(100)
    expect(updates).toEqual([...updates].sort((a, b) => a - b))

    const { stdout: chapters } = await run(ffmpeg!, ['-v', 'error', '-i', output, '-f', 'ffmetadata', '-'])
    expect(chapters).toContain('title=Season highlights')
    expect(chapters).toContain('title=vs Rink A')
    expect(chapters).toContain('title=vs Rink B')
    expect(chapters.indexOf('title=vs Rink A')).toBeLessThan(chapters.indexOf('title=vs Rink B'))
    const info = await run(ffmpeg!, ['-i', output]).then(() => '', (error: { stderr: string }) => error.stderr)
    expect(info).toMatch(/Duration: 00:00:04\.50/)
    expect(info).toMatch(/Video:.*1920x1080.*30 fps/)
    expect(info).toMatch(/Audio: aac.*48000 Hz, stereo/)

    const sample = async (seconds: number) => {
      const { stdout } = await run(ffmpeg!, [
        '-v', 'error', '-ss', String(seconds), '-i', output, '-an', '-frames:v', '1',
        '-vf', 'crop=2:2,scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
      ], { encoding: 'buffer' })
      return stdout
    }
    expect((await sample(2.4))[0]).toBeGreaterThan(200)
    expect(Math.max(...Array.from(await sample(2.97)))).toBeLessThan(15)
    expect((await sample(3.6))[2]).toBeGreaterThan(200)

    const peakAudio = async (seconds: number) => {
      const { stderr } = await run(ffmpeg!, [
        '-ss', String(seconds), '-i', output, '-t', '0.3', '-vn', '-af', 'volumedetect', '-f', 'null', '-',
      ])
      return Number(/max_volume: (-?\d+(?:\.\d+)?)/.exec(stderr)?.[1])
    }
    expect(await peakAudio(2.35)).toBeGreaterThan(-30)
    expect(await peakAudio(3.6)).toBeLessThan(-80)

    const original = await fsp.readFile(output)
    const controller = new AbortController()
    const cancelled = await encodeSeasonReel(
      { ...request, introPng: null }, output, ffmpeg!, controller.signal,
      (event) => { if (event.percent > 0) controller.abort() },
    )
    expect(cancelled).toEqual({ status: 'cancelled' })
    expect(await fsp.readFile(output)).toEqual(original)
    expect((await fsp.readdir(directory)).some((file) => file.startsWith('.replay-season-'))).toBe(false)
  } finally {
    await fsp.rm(directory, { recursive: true, force: true })
  }
}, 30_000)

test.runIf(!!ffmpeg)('exports an inline card and synchronized comparison using the shorter range and left audio', async () => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'replay-test-composition-'))
  const encode = (...args: string[]) => run(ffmpeg!, ['-v', 'error', ...args])
  try {
    const leftPath = path.join(directory, 'left.mp4')
    const rightPath = path.join(directory, 'right.mp4')
    const silentPath = path.join(directory, 'silent.mp4')
    const card = path.join(directory, 'card.png')
    const output = path.join(directory, 'Review.mp4')
    await Promise.all([
      encode('-f', 'lavfi', '-i', 'color=red:s=320x180:r=25',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
        '-t', '2', '-c:v', 'libx264', '-c:a', 'aac', leftPath),
      encode('-f', 'lavfi', '-i', "color=blue:s=180x320:r=24,drawbox=color=yellow:t=fill:enable='lt(t,0.4)'",
        '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100',
        '-t', '2', '-c:v', 'libx264', '-c:a', 'aac', rightPath),
      encode('-f', 'lavfi', '-i', 'color=magenta:s=1920x1080:r=1', '-frames:v', '1', '-threads:v', '1', card),
    ])
    await encode('-i', leftPath, '-an', '-c:v', 'copy', silentPath)
    const compare = {
      title: 'Same drill', videoPath: leftPath, start: 0.2, end: 1.6,
      compare: { videoPath: rightPath, start: 0.6, end: 1.3 },
    }
    const discussion = {
      title: 'Discuss the gap', videoPath: '', start: 0, end: 23 / 30,
      cardPng: new Uint8Array(await fsp.readFile(card)),
    }
    const regular = { title: 'Finish', videoPath: rightPath, start: 0, end: 0.8 }
    const request: SeasonReelRequest = {
      id: 'coaching-review', title: 'Coaching review', introPng: discussion.cardPng, transitions: 'cut',
      clips: [regular, discussion, compare, regular],
    }
    expect(validSeasonReelRequest(request)).toBe(true)
    for (const clip of [
      { ...discussion, videoPath: leftPath },
      { ...discussion, end: 31 },
      { ...discussion, cardPng: new Uint8Array([0]) },
      { ...discussion, compare: compare.compare },
      { ...compare, compare: { ...compare.compare, start: -1 } },
      { ...compare, compare: { ...compare.compare, videoPath: '' } },
    ]) expect(validSeasonReelRequest({ ...request, clips: [clip] })).toBe(false)

    const result = await encodeSeasonReel(request, output, ffmpeg!, new AbortController().signal, () => {})
    expect(result).toEqual({ status: 'saved', path: output, starts: [2, 84 / 30, 107 / 30, 128 / 30] })

    const { stdout: chapters } = await run(ffmpeg!, ['-v', 'error', '-i', output, '-f', 'ffmetadata', '-'])
    // FFmpeg can emit different chapter time bases for identical MP4 times.
    const chapterTimes = chapters.split('[CHAPTER]').slice(1).map(section => {
      const [, num, den, start, end, title] = /TIMEBASE=(\d+)\/(\d+)\s+START=(\d+)\s+END=(\d+)\s+title=([^\r\n]+)/.exec(section)!
      const ms = (value: string) => Math.round(Number(value) * Number(num) * 1000 / Number(den))
      return [ms(start), ms(end), title]
    })
    expect(chapterTimes.slice(2, 4)).toEqual([[2800, 3567, 'Discuss the gap'], [3567, 4267, 'Same drill']])
    const { stderr: timestamps } = await run(ffmpeg!, [
      '-i', output, '-an', '-vf', "select='eq(n,84)+eq(n,107)+eq(n,128)',showinfo", '-f', 'null', '-',
    ])
    expect(Array.from(timestamps.matchAll(/pts:\s*(\d+)\s+pts_time:/g), ([, pts]) => Number(pts)))
      .toEqual([84, 107, 128].map((frame) => frame * 3000))
    const sample = async (seconds: number, x: number) => {
      const { stdout } = await run(ffmpeg!, [
        '-v', 'error', '-ss', String(seconds), '-i', output, '-an', '-frames:v', '1',
        '-vf', `crop=2:2:${x}:540,scale=1:1`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
      ], { encoding: 'buffer' })
      return Array.from(stdout)
    }
    const inline = await sample(3, 480)
    expect(inline[0]).toBeGreaterThan(200)
    expect(inline[1]).toBeLessThan(20)
    expect(inline[2]).toBeGreaterThan(200)
    const left = await sample(3.7, 480)
    const right = await sample(3.7, 1440)
    expect(left[0]).toBeGreaterThan(200)
    expect(left[2]).toBeLessThan(20)
    expect(right[0]).toBeLessThan(20)
    expect(right[2]).toBeGreaterThan(200)
    expect((await sample(4.3, 960))[1]).toBeGreaterThan(200)

    const decodeAudio = async (seconds: number, file = output) => (await run(ffmpeg!, [
      '-v', 'error', '-ss', String(seconds), '-i', file, '-t', '0.2', '-vn',
      '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', '-',
    ], { encoding: 'buffer' })).stdout
    const silence = await decodeAudio(3)
    expect(silence.some((byte) => byte !== 0)).toBe(false)
    const voice = await decodeAudio(3.7)
    let risingCrossings = 0
    for (let offset = 2; offset < voice.length; offset += 2) {
      if (voice.readInt16LE(offset - 2) < 0 && voice.readInt16LE(offset) >= 0) risingCrossings++
    }
    expect(risingCrossings).toBeGreaterThan(83)
    expect(risingCrossings).toBeLessThan(93)

    const colliding = path.join(directory, 'alias.mp4')
    await fsp.link(rightPath, colliding)
    expect(await encodeSeasonReel(request, colliding, ffmpeg!, new AbortController().signal, () => {})).toEqual({
      status: 'error', error: 'Choose a destination separate from the source videos',
    })
    const silentOutput = path.join(directory, 'Silent review.mp4')
    const silentCompare = { ...compare, videoPath: silentPath, start: 1.4, end: 2.012 }
    expect(await encodeSeasonReel({
      ...request, introPng: null, transitions: 'dip', clips: [discussion, silentCompare, regular],
    }, silentOutput, ffmpeg!, new AbortController().signal, () => {})).toEqual({
      status: 'saved', path: silentOutput, starts: [0, 23 / 30, 41 / 30],
    })
    expect((await decodeAudio(1, silentOutput)).some((byte) => byte !== 0)).toBe(false)
  } finally {
    await fsp.rm(directory, { recursive: true, force: true })
  }
}, 30_000)
