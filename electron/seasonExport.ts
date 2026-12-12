import { spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { parseFfmpegProbeOutput } from './clipExport'
import { buildChapterMetadata, buildReelAssembleArgs, buildReelConcatList } from './reelExport'
import type { ReelChapter, VideoProbe } from '../src/types/clip'
import {
  MAX_SEASON_REEL_CLIPS, SEASON_REEL_WIDTH as WIDTH, SEASON_REEL_HEIGHT as HEIGHT,
  type SeasonReelClip, type SeasonReelProgress, type SeasonReelRequest, type SeasonReelResult,
} from '../src/types/seasonExport'

const FPS = 30
const INTRO_FRAMES = 60
const MAX_CARD_SECONDS = 30
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const DEMUXERS: Record<string, string> = {
  '.mp4': 'mov', '.mov': 'mov', '.webm': 'matroska', '.mkv': 'matroska', '.avi': 'avi',
}

function validPng(value: unknown): boolean {
  if (!(value instanceof Uint8Array) || value.byteLength < 33 || value.byteLength > 8 * 1024 * 1024) return false
  const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  return bytes.subarray(0, 8).equals(PNG_MAGIC) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.readUInt32BE(16) === WIDTH && bytes.readUInt32BE(20) === HEIGHT
}

type SourceRange = Pick<SeasonReelClip, 'videoPath' | 'start' | 'end'>

function validSourceRange(range: SourceRange): boolean {
  return !!range && typeof range.videoPath === 'string' && !!range.videoPath &&
    Number.isFinite(range.start) && range.start >= 0 &&
    Number.isFinite(range.end) && range.end > range.start &&
    Number.isSafeInteger(Math.ceil(range.end * FPS))
}

function validClip(clip: SeasonReelClip): boolean {
  if (!clip || typeof clip.title !== 'string' || clip.title.length > 200) return false
  if (clip.cardPng !== undefined) {
    return validPng(clip.cardPng) && clip.compare === undefined && clip.videoPath === '' &&
      clip.start === 0 && Number.isFinite(clip.end) && clip.end > 0 && clip.end <= MAX_CARD_SECONDS
  }
  return validSourceRange(clip) && (clip.compare === undefined || validSourceRange(clip.compare))
}

export function validSeasonReelRequest(value: unknown): value is SeasonReelRequest {
  if (!value || typeof value !== 'object') return false
  const { id, title, introPng, transitions, clips } = value as SeasonReelRequest
  return typeof id === 'string' && /^[a-z0-9-]{1,80}$/i.test(id) &&
    typeof title === 'string' && !!title.trim() && title.length <= 120 &&
    (introPng === null || validPng(introPng)) &&
    (transitions === 'dip' || transitions === 'cut') &&
    Array.isArray(clips) && clips.length > 0 && clips.length <= MAX_SEASON_REEL_CLIPS &&
    Array.from(clips).every(validClip)
}

function runFfmpeg(
  binary: string,
  args: string[],
  signal: AbortSignal,
  onTime?: (seconds: number) => void,
): Promise<{ code: number | null; stderr: string; frames: number }> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['-hide_banner', '-nostdin', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], signal, killSignal: 'SIGKILL', windowsHide: true,
    })
    let stderr = ''
    let failure: Error | undefined
    let pending = ''
    let frames = 0
    child.stdout.on('data', (chunk: Buffer) => {
      pending += chunk.toString()
      let newline: number
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).trim()
        pending = pending.slice(newline + 1)
        if (line.startsWith('frame=')) frames = Number(line.slice(6)) || frames
        // A video-only framecrc stream has one row per packet, with stream index 0.
        if (line.startsWith('0,')) frames++
        const time = /^out_time_(?:us|ms)=(-?\d+)$/.exec(line)
        if (time) onTime?.(Number(time[1]) / 1_000_000)
      }
    })
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-16_384) })
    child.once('error', (error) => { failure = error })
    child.once('close', (code) => {
      if (failure) reject(failure)
      else resolve({ code, stderr, frames })
    })
  })
}

export async function verifyAssembledFrames(
  binary: string, file: string, expected: number, reported: number, signal: AbortSignal,
): Promise<void> {
  if (reported === expected) return
  // Stream-copy progress varies across FFmpeg builds. Count the staged MP4's
  // H.264 packets directly without decoding the video or buffering a full reel.
  const check = await runFfmpeg(binary, [
    '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-c:v', 'copy', '-f', 'framecrc', 'pipe:1',
  ], signal)
  if (check.code !== 0) throw new Error(check.stderr.trim() || 'Could not verify the assembled MP4')
  if (check.frames !== expected) {
    throw new Error(`The assembled MP4 contains ${check.frames} of ${expected} expected video frames`)
  }
}

function sourceInput(videoPath: string, seek = 0): string[] {
  const demuxer = DEMUXERS[path.extname(videoPath).toLowerCase()]
  if (!demuxer) throw new Error('Unsupported source video format')
  return ['-protocol_whitelist', 'file', '-f', demuxer, '-ss', String(seek), '-i', videoPath]
}

const ENCODE_PART = [
  '-map', '[v]', '-map', '[a]', '-map_metadata', '-1', '-map_chapters', '-1',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-preset', 'veryfast', '-crf', '19',
  '-threads:v', '4', '-video_track_timescale', '90000',
  // PCM in the working MOV avoids adding AAC priming at every cut. Encode AAC once at the end.
  '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-progress', 'pipe:1', '-nostats',
]
const SILENT_INPUT = ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']

function fades(frames: number, fadeIn: boolean, fadeOut: boolean) {
  const fadeFrames = Math.min(7, Math.floor((frames - 2) / 3))
  const videoFade: string[] = []
  const audioFade: string[] = []
  if (fadeFrames > 0 && fadeIn) {
    videoFade.push(`fade=t=in:s=0:n=${fadeFrames}`)
    audioFade.push(`afade=t=in:st=0:d=${fadeFrames / FPS}`)
  }
  if (fadeFrames > 0 && fadeOut) {
    videoFade.push(`fade=t=out:s=${frames - fadeFrames - 1}:n=${fadeFrames}`)
    audioFade.push(`afade=t=out:st=${(frames - fadeFrames) / FPS}:d=${fadeFrames / FPS}`)
  }
  return { videoFade, audioFade }
}

function fitVideo(width: number): string {
  return [
    `scale=w='max(2,trunc(min(${width},${HEIGHT}*dar)/2)*2)':h='max(2,trunc(min(${HEIGHT},${width}/dar)/2)*2)':flags=lanczos`,
    'setsar=1', `pad=${width}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2`, 'format=yuv420p',
  ].join(',')
}

function clipArgs(
  clip: SeasonReelClip, frames: number, hasAudio: boolean, fadeIn: boolean, fadeOut: boolean,
): string[] {
  const duration = frames / FPS
  const { videoFade, audioFade } = fades(frames, fadeIn, fadeOut)
  const compare = clip.compare
  const pad = 'tpad=stop_mode=clone:stop_duration=0.1'
  let video: string
  if (compare) {
    const pane = `fps=${FPS}:start_time=0,${fitVideo(WIDTH / 2)},${pad}`
    video = `[0:V:0]${pane}[left];[1:V:0]${pane}[right];` +
      `[left][right]${['hstack=shortest=1', ...videoFade].join(',')}[v]`
  } else {
    video = `[0:V:0]${[`fps=${FPS}`, fitVideo(WIDTH), pad, ...videoFade].join(',')}[v]`
  }
  const audio = [
    'aresample=48000:async=1:first_pts=0', 'aformat=channel_layouts=stereo',
    `atrim=duration=${duration}`,
    ...(hasAudio ? ['dynaudnorm=f=250:g=5:p=0.9:m=4:r=0.12'] : []),
    'apad', ...audioFade,
  ].join(',')
  return [
    '-loglevel', 'error', '-filter_complex_threads', '2', '-threads', '4',
    ...sourceInput(clip.videoPath, clip.start),
    ...(compare ? ['-threads', '4', ...sourceInput(compare.videoPath, compare.start)] : []),
    ...(hasAudio ? [] : SILENT_INPUT),
    '-filter_complex', `${video};[${hasAudio ? 0 : compare ? 2 : 1}:a:0]${audio}[a]`,
    '-t', String(duration), ...ENCODE_PART,
  ]
}

function cardArgs(png: string, frames: number, fadeIn: boolean, fadeOut: boolean): string[] {
  const { videoFade } = fades(frames, fadeIn, fadeOut)
  const video = ['setsar=1', 'format=yuv420p', `tpad=stop_mode=clone:stop=${frames - 1}`, ...videoFade].join(',')
  return [
    '-loglevel', 'error', '-filter_complex_threads', '2', '-f', 'image2', '-framerate', String(FPS),
    '-c:v', 'png', '-i', png, ...SILENT_INPUT,
    '-filter_complex', `[0:v:0]${video}[v];[1:a:0]anull[a]`,
    '-t', String(frames / FPS), ...ENCODE_PART,
  ]
}

function introArgs(png: string): string[] {
  const motion = `zoompan=z='1+0.045*(1-pow(1-on/${INTRO_FRAMES},3))':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${INTRO_FRAMES}:s=${WIDTH}x${HEIGHT}:fps=${FPS}`
  return [
    '-loglevel', 'error', '-filter_complex_threads', '2', '-f', 'image2', '-c:v', 'png', '-i', png, ...SILENT_INPUT,
    '-filter_complex',
    `[0:v:0]scale=${WIDTH * 2}:${HEIGHT * 2},${motion},setsar=1,format=yuv420p,fade=t=in:n=10,fade=t=out:s=51:n=8[v];[1:a:0]anull[a]`,
    '-t', String(INTRO_FRAMES / FPS), ...ENCODE_PART,
  ]
}

async function destinationStat(file: string) {
  try {
    const stat = await fsp.lstat(file)
    if (!stat.isFile()) throw new Error('Choose a regular MP4 file as the destination')
    return stat
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function concatParts(parts: string[], chapters: ReelChapter[]): string {
  return parts.map((file, index) => {
    const { startFrame, frameCount } = chapters[index]
    // Round cumulative endpoints, so sub-frame timescale rounding cannot build up across clips.
    const startUs = Math.round(startFrame * 1_000_000 / FPS)
    const endUs = Math.round((startFrame + frameCount) * 1_000_000 / FPS)
    return `${buildReelConcatList([file])}duration ${((endUs - startUs) / 1_000_000).toFixed(6)}\n`
  }).join('')
}

export async function encodeSeasonReel(
  request: SeasonReelRequest,
  output: string,
  binary: string,
  signal: AbortSignal,
  progress: (event: SeasonReelProgress) => void,
): Promise<SeasonReelResult> {
  let directory: string | undefined
  try {
    const previous = await destinationStat(output)
    const probes = new Map<string, VideoProbe>()
    const report = (percent: number, detail: string) => progress({ id: request.id, percent, detail })
    report(0, 'Checking source footage')
    const prepareSource = async ({ videoPath, start, end }: SourceRange, title: string) => {
      if (videoPath === output) throw new Error('Choose a destination separate from the source videos')
      let probe = probes.get(videoPath)
      if (!probe) {
        if (previous) {
          const source = await fsp.stat(videoPath)
          if (source.ino !== 0 && source.ino === previous.ino && source.dev === previous.dev) {
            throw new Error('Choose a destination separate from the source videos')
          }
        }
        const { stderr } = await runFfmpeg(binary, sourceInput(videoPath), signal)
        const result = parseFfmpegProbeOutput(stderr)
        if ('error' in result) throw new Error(`Unable to read “${title}”: ${result.error}`)
        probes.set(videoPath, result)
        probe = result
      }
      if (start >= probe.duration || end > probe.duration + 0.02) {
        throw new Error(`“${title}” extends past the end of its source video`)
      }
      const frames = Math.max(1, Math.round((Math.min(end, probe.duration) - start) * FPS))
      return { frames, hasAudio: probe.hasAudio }
    }
    const clips: { clip: SeasonReelClip; frames: number; hasAudio: boolean }[] = []
    for (const clip of request.clips) {
      if (clip.cardPng) {
        clips.push({ clip, frames: Math.max(1, Math.round(clip.end * FPS)), hasAudio: false })
        continue
      }
      const left = await prepareSource(clip, clip.title)
      const right = clip.compare ? await prepareSource(clip.compare, clip.title) : left
      clips.push({ clip, frames: Math.min(left.frames, right.frames), hasAudio: left.hasAudio })
    }
    signal.throwIfAborted()

    // Work on the destination filesystem so final publication is an atomic rename.
    const workDir = await fsp.mkdtemp(path.join(path.dirname(output), '.replay-season-'))
    directory = workDir
    const total = clips.reduce((sum, { frames }) => sum + frames, request.introPng ? INTRO_FRAMES : 0)
    const parts: string[] = []
    const chapters: ReelChapter[] = []
    const starts: number[] = []
    let completed = 0
    let lastPercent = 0
    const encodePart = async (args: string[], frames: number, name: string, detail: string) => {
      const file = `part-${parts.length}.mov`
      report(lastPercent, detail)
      const result = await runFfmpeg(binary, [...args, path.join(workDir, file)], signal, (seconds) => {
        const percent = Math.floor(94 * (completed + Math.max(0, Math.min(frames, seconds * FPS))) / total)
        if (percent <= lastPercent) return
        lastPercent = percent
        report(percent, detail)
      })
      if (result.code !== 0) throw new Error(result.stderr.trim() || `Could not encode “${name}”`)
      if (result.frames !== frames) throw new Error(`“${name}” did not contain the full selected range`)
      parts.push(file)
      chapters.push({ title: name, startFrame: completed, frameCount: frames })
      completed += frames
    }

    if (request.introPng) {
      const png = path.join(workDir, 'intro.png')
      await fsp.writeFile(png, request.introPng)
      await encodePart(introArgs(png), INTRO_FRAMES, request.title, 'Animating opening title')
    }
    for (let index = 0; index < clips.length; index++) {
      const { clip, frames, hasAudio } = clips[index]
      const fadeIn = request.transitions === 'dip' && (index > 0 || request.introPng !== null)
      const fadeOut = request.transitions === 'dip' && index < clips.length - 1
      starts.push(completed / FPS)
      let args: string[]
      if (clip.cardPng) {
        const png = path.join(workDir, `card-${index}.png`)
        await fsp.writeFile(png, clip.cardPng)
        args = cardArgs(png, frames, fadeIn, fadeOut)
      } else {
        args = clipArgs(clip, frames, hasAudio, fadeIn, fadeOut)
      }
      await encodePart(
        args, frames, clip.title, `Encoding item ${index + 1} of ${clips.length}`,
      )
    }

    report(94, 'Assembling MP4')
    const listPath = path.join(workDir, 'parts.txt')
    const metadataPath = path.join(workDir, 'chapters.txt')
    const stagedPath = path.join(workDir, 'season-reel.mp4')
    await Promise.all([
      fsp.writeFile(listPath, concatParts(parts, chapters)),
      fsp.writeFile(metadataPath, buildChapterMetadata(chapters, FPS)),
    ])
    const result = await runFfmpeg(binary, [
      '-loglevel', 'error', ...buildReelAssembleArgs({ listPath, metadataPath, outputPath: stagedPath, hasAudio: true }),
    ], signal, (seconds) => report(94 + Math.floor(Math.max(0, Math.min(1, seconds * FPS / total)) * 5), 'Assembling MP4'))
    if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not assemble the MP4')
    await verifyAssembledFrames(binary, stagedPath, total, result.frames, signal)
    const current = await destinationStat(output)
    if (previous?.ino !== current?.ino || previous?.dev !== current?.dev ||
        previous?.size !== current?.size || previous?.mtimeMs !== current?.mtimeMs) {
      throw new Error('The selected destination changed during the export')
    }
    signal.throwIfAborted()
    await fsp.rename(stagedPath, output)
    report(100, 'Export complete')
    return { status: 'saved', path: output, starts }
  } catch (error) {
    if (signal.aborted) return { status: 'cancelled' }
    return { status: 'error', error: error instanceof Error ? error.message : 'Could not export the season reel' }
  } finally {
    if (directory) await fsp.rm(directory, { recursive: true, force: true, maxRetries: 4 }).catch(() => {})
  }
}
