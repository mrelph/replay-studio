import { describe, it, expect, afterAll } from 'vitest'
import { spawn, spawnSync } from 'child_process'
import fs from 'fs'
import fsp from 'fs/promises'
import os from 'os'
import path from 'path'
import {
  parseFfmpegProbeOutput,
  probeVideo,
  buildClipEncodeFilterGraph,
  frameWindowStart,
  alignSegmentsToFrames,
  buildOverlayConcatList,
  computeSeekOffset,
  validateClipEncodeOptions,
  validateOverlaySpans,
  validateMagnifierOps,
  segmentFrameCountsForBuilder,
  startClipEncodeJob,
  addOverlayToJob,
  encodeRgbaPng,
  runClipEncodeJob,
  cancelClipEncodeJob,
  withFilterScript,
  MAX_INLINE_FILTER_GRAPH,
} from './clipExport'
import { getFfmpegBinaryPath } from './ffmpegExport'
import type { ClipEncodeStartOptions, MagnifierOp, OutputSegment, OverlaySpan, SpeedGrid } from '../src/types/clip'

// ---------------------------------------------------------------------------
// Realistic ffmpeg -i stderr samples
// ---------------------------------------------------------------------------

const STDERR_29_97_WITH_AUDIO = `ffmpeg version 6.0 Copyright (c) 2000-2023 the FFmpeg developers
  built with gcc 12
  configuration: --enable-gpl
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'game.mp4':
  Metadata:
    major_brand     : isom
    minor_version   : 512
    compatible_brands: isomiso2avc1mp41
    encoder         : Lavf60.3.100
  Duration: 00:32:14.83, start: 0.000000, bitrate: 8123 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1920x1080 [SAR 1:1 DAR 16:9], 8000 kb/s, 29.97 fps, 29.97 tbr, 90k tbn (default)
    Metadata:
      handler_name    : VideoHandler
      vendor_id       : [0][0][0][0]
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 123 kb/s (default)
    Metadata:
      handler_name    : SoundHandler
      vendor_id       : [0][0][0][0]
At least one output file must be specified
`

const STDERR_59_94_NO_AUDIO = `ffmpeg version 6.0
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'slowmo.mp4':
  Duration: 00:00:12.10, start: 0.000000, bitrate: 15234 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1280x720, 15000 kb/s, 59.94 fps, 59.94 tbr, 60k tbn (default)
At least one output file must be specified
`

const STDERR_25_FPS = `ffmpeg version 6.0
Input #0, mpegts, from 'pal.ts':
  Duration: 00:00:45.00, start: 1.400000, bitrate: 4200 kb/s
  Program 1
    Stream #0:0[0x100]: Video: mpeg2video (Main), yuv420p(tv, bt601), 720x576 [SAR 16:15 DAR 4:3], 25 fps, 25 tbr, 90k tbn
    Stream #0:1[0x101](eng): Audio: mp2, 48000 Hz, stereo, s16p, 192 kb/s
At least one output file must be specified
`

const STDERR_ROTATED_SAR = `ffmpeg version 6.0
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'phone.mov':
  Duration: 00:00:08.55, start: 0.000000, bitrate: 20123 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 1080x1920 [SAR 1:1 DAR 9:16], 20000 kb/s, 30 fps, 30 tbr, 600k tbn (default)
    Metadata:
      rotate          : 90
    Side data:
      displaymatrix: rotation of -90.00 degrees
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s (default)
At least one output file must be specified
`

const STDERR_TBR_FALLBACK = `ffmpeg version 6.0
Input #0, avi, from 'legacy.avi':
  Duration: 00:01:00.00, start: 0.000000, bitrate: 3000 kb/s
  Stream #0:0: Video: mpeg4 (Advanced Simple Profile) (XVID / 0x44495658), yuv420p, 640x480, 23.98 tbr, 23.98 tbn, 23.98 tbc
  Stream #0:1: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s
At least one output file must be specified
`

const STDERR_NO_VIDEO_STREAM = `ffmpeg version 6.0
Input #0, mp3, from 'song.mp3':
  Duration: 00:03:30.00, start: 0.000000, bitrate: 128 kb/s
  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s
At least one output file must be specified
`

describe('parseFfmpegProbeOutput', () => {
  it('parses 29.97 fps with audio', () => {
    const probe = parseFfmpegProbeOutput(STDERR_29_97_WITH_AUDIO)
    expect(probe).toEqual({
      width: 1920,
      height: 1080,
      fps: 29.97,
      duration: 32 * 60 + 14.83,
      hasAudio: true,
    })
  })

  it('parses 59.94 fps with no audio track', () => {
    const probe = parseFfmpegProbeOutput(STDERR_59_94_NO_AUDIO)
    expect(probe).toEqual({
      width: 1280,
      height: 720,
      fps: 59.94,
      duration: 12.1,
      hasAudio: false,
    })
  })

  it('parses 25 fps PAL with SAR/DAR annotations', () => {
    const probe = parseFfmpegProbeOutput(STDERR_25_FPS)
    expect(probe).toEqual({
      width: 720,
      height: 576,
      fps: 25,
      duration: 45,
      hasAudio: true,
    })
  })

  it('parses a rotated phone video, reporting coded (unrotated) dimensions', () => {
    const probe = parseFfmpegProbeOutput(STDERR_ROTATED_SAR)
    expect(probe).toEqual({
      width: 1080,
      height: 1920,
      fps: 30,
      duration: 8.55,
      hasAudio: true,
    })
  })

  it('falls back to tbr when no explicit fps is printed', () => {
    const probe = parseFfmpegProbeOutput(STDERR_TBR_FALLBACK)
    expect(probe).toEqual({
      width: 640,
      height: 480,
      fps: 23.98,
      duration: 60,
      hasAudio: true,
    })
  })

  it('errors when there is no video stream', () => {
    const probe = parseFfmpegProbeOutput(STDERR_NO_VIDEO_STREAM)
    expect(probe).toHaveProperty('error')
  })

  it('errors on empty input', () => {
    expect(parseFfmpegProbeOutput('')).toHaveProperty('error')
  })
})

// ---------------------------------------------------------------------------
// computeSeekOffset
// ---------------------------------------------------------------------------

describe('computeSeekOffset', () => {
  it('uses the first segment\'s play start', () => {
    const segments: OutputSegment[] = [{ kind: 'play', srcStart: 12.5, srcEnd: 20 }]
    expect(computeSeekOffset(segments)).toBe(12.5)
  })

  it('uses the first segment\'s hold time', () => {
    const segments: OutputSegment[] = [
      { kind: 'hold', srcTime: 3, duration: 1 },
      { kind: 'play', srcStart: 3, srcEnd: 10 },
    ]
    expect(computeSeekOffset(segments)).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// buildClipEncodeFilterGraph (pure filter/arg builder)
// ---------------------------------------------------------------------------

const BASE_INPUT = {
  outputPath: '/exports/clip.mp4',
  sourcePath: '/videos/game.mp4',
  fps: 30,
}

describe('frame alignment of cut points', () => {
  const fps = 30000 / 1001

  it('keeps the frame on screen at a mid-frame time, not the next one', () => {
    // Frame 150 spans [5.005, 5.0384); a playhead just inside it (as after
    // frame-stepping) must select frame 150, whose PTS lies in the window.
    const start = frameWindowStart(150 / fps + 1e-4, fps)
    expect(start).toBeLessThan(150 / fps)
    expect(start + 1 / fps).toBeGreaterThan(150 / fps)
    expect(start + 1 / fps).toBeLessThan(151 / fps)
  })

  it('clamps at the start of the video', () => {
    expect(frameWindowStart(0, 30)).toBe(0)
  })

  it('shifts play ranges and hold frames alike, preserving hold durations', () => {
    const aligned = alignSegmentsToFrames([
      { kind: 'play', srcStart: 3.0, srcEnd: 5.0051 },
      { kind: 'hold', srcTime: 5.0051, duration: 3 },
    ], fps)
    expect(aligned[0]).toEqual({ kind: 'play', srcStart: 88.5 / fps, srcEnd: 149.5 / fps })
    expect(aligned[1]).toEqual({ kind: 'hold', srcTime: 149.5 / fps, duration: 3 })
  })
})

describe('buildClipEncodeFilterGraph', () => {
  it('builds a high-quality, no-audio, no-overlay, no-magnifier command with an accurate input seek', () => {
    const segments: OutputSegment[] = [{ kind: 'play', srcStart: 10, srcEnd: 12 }]
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT,
      frameCount: 60,
      quality: 'high',
      segments,
      hasAudio: false,
      magnifiers: [],
    })

    expect(args).toEqual([
      '-y',
      // Half a frame early, so the frame on screen at 10 s survives the seek.
      '-ss', '9.983333',
      '-i', '/videos/game.mp4',
      '-filter_complex',
      '[0:v]trim=start=0.000000:end=2.000000,setpts=PTS-STARTPTS[v0];' +
        '[v0]concat=n=1:v=1:a=0[vbase0];' +
        '[vbase0]fps=30.000000,tpad=stop_mode=clone:stop_duration=0.5[vbase];' +
        '[vbase]scale=trunc(iw/2)*2:trunc(ih/2)*2[vout]',
      '-map', '[vout]',
      '-r', '30.000000',
      '-frames:v', '60',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-progress', 'pipe:1',
      '-nostats',
      '/exports/clip.mp4',
    ])
  })

  it('shifts play and hold segment times by the seek offset, and locks the hold to its exact frame count', () => {
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 10, srcEnd: 12.5 },
      { kind: 'hold', srcTime: 12.5, duration: 1.5 },
    ]
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT,
      frameCount: 120,
      quality: 'medium',
      segments,
      hasAudio: true,
      magnifiers: [],
    })

    expect(args).toContain('-ss')
    expect(args[args.indexOf('-ss') + 1]).toBe('9.983333')

    const filter = args[args.indexOf('-filter_complex') + 1]
    // Play segment shifted by the 10s seek offset: [0, 2.5).
    expect(filter).toContain('[0:v]trim=start=0.000000:end=2.500000,setpts=PTS-STARTPTS[v0]')
    // Hold: one frame at the shifted time (2.5), looped to its exact frame count (45 frames @ 30fps = 1.5s).
    expect(filter).toContain(
      '[0:v]trim=start=2.500000:end=2.533333,setpts=PTS-STARTPTS,loop=loop=44:size=1:start=0,setpts=N/(30.000000*TB)[v1]'
    )
    expect(filter).toContain('[v0][v1]concat=n=2:v=1:a=0[vbase0]')
    expect(filter).toContain('[vbase0]fps=30.000000,tpad=stop_mode=clone:stop_duration=0.5[vbase]')
    expect(filter).toContain('[vbase]scale=-2:min(ih\\,720)[vout]')

    // Audio built from the same single (seeked) input, same time shift.
    expect(filter).toContain(
      '[0:a]atrim=start=0.000000:end=2.500000,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a0]'
    )
    expect(filter).toContain(
      'anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=1.500000,asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[a1]'
    )
    expect(filter).toContain('[a0][a1]concat=n=2:v=0:a=1[aout]')

    expect(args).not.toContain('-f') // no second (overlay) input
    expect(args).toContain('-map')
    expect(args[args.indexOf('-map') + 1]).toBe('[vout]')
    const secondMapIndex = args.indexOf('-map', args.indexOf('-map') + 1)
    expect(args[secondMapIndex + 1]).toBe('[aout]')
    expect(args).toContain('-c:a')
    expect(args).toContain('aac')
  })

  it('adds a second (concat demuxer) input and overlay filter when an overlay list is given', () => {
    const segments: OutputSegment[] = [{ kind: 'play', srcStart: 0, srcEnd: 2 }]
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT,
      frameCount: 60,
      quality: 'high',
      segments,
      hasAudio: false,
      overlayConcatListPath: '/tmp/job/overlay_list.txt',
      magnifiers: [],
    })

    expect(args).toContain('-f')
    expect(args[args.indexOf('-f') + 1]).toBe('concat')
    expect(args).toContain('-safe')
    expect(args).toContain('/tmp/job/overlay_list.txt')

    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain('[1:v]fps=30.000000,format=rgba[ovl]')
    expect(filter).toContain('[vbase][ovl]overlay=0:0:format=auto:eof_action=pass[vov]')
    expect(filter).toContain('[vov]scale=trunc(iw/2)*2:trunc(ih/2)*2[vout]')
  })

  it('builds a crop/scale/circular-mask/overlay chain per magnifier, chained onto the drawing overlay', () => {
    const segments: OutputSegment[] = [{ kind: 'play', srcStart: 0, srcEnd: 2 }]
    const magnifiers: MagnifierOp[] = [
      {
        sourceRect: { x: 100, y: 100, width: 80, height: 80 },
        destCircle: { centerX: 500, centerY: 300, radius: 60 },
        enable: [{ start: 0, end: 1 }, { start: 1.5, end: 2 }],
      },
    ]
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT,
      frameCount: 60,
      quality: 'high',
      segments,
      hasAudio: false,
      overlayConcatListPath: '/tmp/job/overlay_list.txt',
      magnifiers,
    })

    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain('[vbase]split=2[vbase_ovl][vbase_mag0]')
    expect(filter).toContain('[vbase_mag0]crop=80:80:100:100,scale=120:120,format=rgba,geq=')
    expect(filter).toContain(
      "[vbase_ovl][magcirc0]overlay=440:240:enable='between(t\\,0.000000\\,1.000000)+between(t\\,1.500000\\,2.000000)':eof_action=pass[vmagfinal]"
    )
    // Drawing overlay chains onto the magnifier's output, not straight onto vbase.
    expect(filter).toContain('[vmagfinal][ovl]overlay=0:0:format=auto:eof_action=pass[vov]')
  })

  it('starts a magnifier window no later than its first output frame when the start has more than six decimals', () => {
    // 14 / 30 rounds up to 0.466667, after frame 14's timestamp; the zoom would start a frame after its ring.
    const magnifiers: MagnifierOp[] = [
      { sourceRect: { x: 0, y: 0, width: 40, height: 40 }, destCircle: { centerX: 100, centerY: 100, radius: 40 }, enable: [{ start: 14 / 30, end: 1 }] },
    ]
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT,
      frameCount: 30,
      quality: 'high',
      segments: [{ kind: 'play', srcStart: 0, srcEnd: 1 }],
      hasAudio: false,
      magnifiers,
    })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain("enable='between(t\\,0.466666\\,1.000000)'")
  })

  it('scales for quality only after all compositing (magnifier + overlay)', () => {
    const segments: OutputSegment[] = [{ kind: 'play', srcStart: 0, srcEnd: 1 }]
    const magnifiers: MagnifierOp[] = [
      { sourceRect: { x: 0, y: 0, width: 40, height: 40 }, destCircle: { centerX: 100, centerY: 100, radius: 40 }, enable: [{ start: 0, end: 1 }] },
    ]
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT,
      frameCount: 30,
      quality: 'low',
      segments,
      hasAudio: false,
      overlayConcatListPath: '/tmp/job/overlay_list.txt',
      magnifiers,
    })
    const filter = args[args.indexOf('-filter_complex') + 1]
    // The only scale= for quality (480p) is the very last filter stage, after [vov].
    expect(filter.endsWith('[vov]scale=-2:min(ih\\,480)[vout]')).toBe(true)
  })
})

// [play 1→2, play 2→3 @0.5, hold 3 for 1 s, play 3→4] at 30 fps plans
// [30, 60, 30, 30] frames; src/export/outputTimeline.ts's segmentFrameCounts
// must give the same numbers for the same case.
const SLOW_CASE: OutputSegment[] = [
  { kind: 'play', srcStart: 1, srcEnd: 2 },
  { kind: 'play', srcStart: 2, srcEnd: 3, speed: 0.5 },
  { kind: 'hold', srcTime: 3, duration: 1 },
  { kind: 'play', srcStart: 3, srcEnd: 4 },
]

// Speed-ramp cases as the renderer plans them (30 fps source; region [2, 4]
// unless noted), as [first source frame, end source frame, speed]. Twin of
// SPEED_CASES in src/export/outputTimeline.test.ts, which checks that
// buildOutputTimeline produces exactly these segments; keep the two in step.
type FrameSegment = [number, number, number]
const RAMP_05: FrameSegment[] = [[68, 112, 0.5], [112, 114, 0.6], [114, 116, 0.7], [116, 118, 0.8], [118, 120, 0.9]]
const SPEED_CASES: Record<string, FrameSegment[]> = {
  // clip 1→5, region at 0.25 / 0.5 / 0.75 / 2
  '0.25': [[30, 60, 1], [60, 62, 0.85], [62, 64, 0.7], [64, 66, 0.55], [66, 68, 0.4], [68, 112, 0.25], [112, 114, 0.4], [114, 116, 0.55], [116, 118, 0.7], [118, 120, 0.85], [120, 150, 1]],
  '0.5': [[30, 60, 1], [60, 62, 0.9], [62, 64, 0.8], [64, 66, 0.7], [66, 68, 0.6], ...RAMP_05, [120, 150, 1]],
  '0.75': [[30, 60, 1], [60, 62, 0.95], [62, 64, 0.9], [64, 66, 0.85], [66, 68, 0.8], [68, 112, 0.75], [112, 114, 0.8], [114, 116, 0.85], [116, 118, 0.9], [118, 120, 0.95], [120, 150, 1]],
  '2': [[30, 60, 1], [60, 62, 1.2], [62, 64, 1.4], [64, 66, 1.6], [66, 68, 1.8], [68, 112, 2], [112, 114, 1.8], [114, 116, 1.6], [116, 118, 1.4], [118, 120, 1.2], [120, 150, 1]],
  // clip 0→5 at 0.5: starts at frame 0
  from0: [[0, 60, 1], [60, 62, 0.9], [62, 64, 0.8], [64, 66, 0.7], [66, 68, 0.6], ...RAMP_05, [120, 150, 1]],
  // clip 2.1→3.9 at 0.5: the in and out points cut both ramps
  cut: [[63, 64, 0.8], [64, 66, 0.7], [66, 68, 0.6], [68, 112, 0.5], [112, 114, 0.6], [114, 116, 0.7], [116, 117, 0.8]],
  // clip 1→5, region [61/30, 4] at 2: an odd number of speed-1 frames before it
  odd: [[30, 61, 1], [61, 63, 1.2], [63, 65, 1.4], [65, 67, 1.6], [67, 69, 1.8], [69, 112, 2], [112, 114, 1.8], [114, 116, 1.6], [116, 118, 1.4], [118, 120, 1.2], [120, 150, 1]],
}

const toSegments = (frames: FrameSegment[], sourceFps: number): OutputSegment[] =>
  frames.map(([a, b, speed]) => (speed === 1 ? { kind: 'play', srcStart: a / sourceFps, srcEnd: b / sourceFps } : { kind: 'play', srcStart: a / sourceFps, srcEnd: b / sourceFps, speed }))

/**
 * The source frame every output frame shows, by the rule both sides share
 * (twin of the helper in src/export/outputTimeline.test.ts): speed-1 frames
 * evenly spaced over the segment, frame f of a speed segment's n frames at
 * `a + floor(f * (b - a) / n + 1e-6)`.
 */
function plannedSourceFrames(frames: FrameSegment[], fps: number, sourceFps: number): number[] {
  const segments = toSegments(frames, sourceFps)
  const counts = segmentFrameCountsForBuilder(segments, fps)
  const out: number[] = []
  segments.forEach((segment, i) => {
    if (segment.kind !== 'play') return
    const [a, b, speed] = frames[i]
    for (let f = 0; f < counts[i]; f++) {
      if (speed === 1) {
        const t = segment.srcStart + (segment.srcEnd - segment.srcStart) * (f / counts[i])
        out.push(Math.floor(t * sourceFps + 1e-3))
      } else {
        out.push(a + Math.floor((f * (b - a)) / counts[i] + 1e-6))
      }
    }
  })
  return out
}

describe('slowed segments', () => {
  it('plans a slowed segment\'s frames from its output duration (agrees with segmentFrameCounts)', () => {
    expect(segmentFrameCountsForBuilder(SLOW_CASE, 30)).toEqual([30, 60, 30, 30])
  })

  it('keeps speed through frame alignment', () => {
    expect(alignSegmentsToFrames(SLOW_CASE, 30)[1]).toEqual({ kind: 'play', srcStart: 59.5 / 30, srcEnd: 89.5 / 30, speed: 0.5 })
  })

  it('picks each slowed frame by output slot, forces exact counts on every concat input, and silences slowed audio', () => {
    const args = buildClipEncodeFilterGraph({ ...BASE_INPUT, frameCount: 150, quality: 'high', segments: SLOW_CASE, hasAudio: true, magnifiers: [] })
    const filter = args[args.indexOf('-filter_complex') + 1]
    const parts = filter.split(';')
    // Speed-1 plays and holds keep today's chains...
    expect(parts).toContain('[0:v]trim=start=0.000000:end=1.000000,setpts=PTS-STARTPTS[v0]')
    expect(parts).toContain('[0:v]trim=start=2.000000:end=3.000000,setpts=PTS-STARTPTS[v3]')
    // ...and each run of them is locked to its planned frame count before the top-level concat.
    expect(parts).toContain('[v0]tpad=stop_mode=clone:stop=1,fps=30.000000,tpad=stop_mode=clone:stop=30,trim=end_frame=30,setpts=N/(30.000000*TB)[g0]')
    expect(parts).toContain('[v2][v3]concat=n=2:v=1:a=0,tpad=stop_mode=clone:stop=1,fps=30.000000,tpad=stop_mode=clone:stop=60,trim=end_frame=60,setpts=N/(30.000000*TB)[g2]')
    expect(parts).toContain(
      '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.000000:end=2.000000,tpad=stop_mode=clone:stop=1,' +
        'setpts=ceil((N-0.000001)*60/30)/(30.000000*TB),fps=30.000000,' +
        'tpad=stop_mode=clone:stop=60,trim=end_frame=60,setpts=N/(30.000000*TB)[v1]'
    )
    const a1 = parts.find((p) => p.endsWith('[a1]')) as string
    expect(a1).toMatch(/^anullsrc.*atrim=duration=2\.000000,/)
    expect(parts).toContain('[0:a]atrim=start=2.000000:end=3.000000,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a3]')
    expect(parts).toContain('[g0][v1][g2]concat=n=3:v=1:a=0[vbase0]')
    expect(parts).toContain('[a0][a1][a2][a3]concat=n=4:v=0:a=1[aout]')
  })

  it('gives a one-frame speed segment a half-slot copy so concat sees its length', () => {
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT, frameCount: 32, quality: 'high', hasAudio: false, magnifiers: [],
      segments: [
        { kind: 'play', srcStart: 1, srcEnd: 2 },
        { kind: 'play', srcStart: 2, srcEnd: 2 + 2 / 30, speed: 1.4 },
        { kind: 'play', srcStart: 2 + 2 / 30, srcEnd: 2 + 4 / 30, speed: 1.6 },
      ],
    })
    const filter = args[args.indexOf('-filter_complex') + 1]
    const v1 = filter.split(';').find((p) => p.endsWith('[v1]')) as string
    expect(v1).toMatch(/trim=end_frame=1,setpts=N\/\(30\.000000\*TB\),tpad=stop_mode=clone:stop=1,settb=AVTB,setpts=N\/\(60\.000000\*TB\)\[v1\]$/)
  })

  it('counts frames from the unaligned edges when a clip with speed segments starts at frame 0', () => {
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 2 },
      { kind: 'play', srcStart: 2, srcEnd: 2 + 3 / 30, speed: 0.5 },
      { kind: 'play', srcStart: 2 + 3 / 30, srcEnd: 3 },
    ]
    // The renderer's counts; aligning would clamp the frame-0 edge and give the first segment 59.5 frames' worth.
    const counts = segmentFrameCountsForBuilder(segments, 30)
    expect(counts).toEqual([60, 6, 27])
    const filter = buildClipEncodeFilterGraph({ ...BASE_INPUT, frameCount: 93, quality: 'high', segments, hasAudio: false, magnifiers: [] })
    const joined = filter[filter.indexOf('-filter_complex') + 1]
    expect(joined).toContain('trim=end_frame=60,setpts=N/(30.000000*TB)[g0]')
    expect(joined).toContain('trim=end_frame=6,setpts=N/(30.000000*TB)[v1]')
    expect(joined).toContain('trim=end_frame=27,setpts=N/(30.000000*TB)[g2]')
  })

  it('builds today\'s graph, string for string, when no segment has a speed other than 1', () => {
    const todays = [
      '-y', '-ss', '9.983333', '-i', '/videos/game.mp4', '-filter_complex',
      '[0:v]trim=start=0.000000:end=2.500000,setpts=PTS-STARTPTS[v0];' +
        '[0:v]trim=start=2.500000:end=2.533333,setpts=PTS-STARTPTS,loop=loop=44:size=1:start=0,setpts=N/(30.000000*TB)[v1];' +
        '[v0][v1]concat=n=2:v=1:a=0[vbase0];' +
        '[vbase0]fps=30.000000,tpad=stop_mode=clone:stop_duration=0.5[vbase];' +
        '[vbase]scale=-2:min(ih\\,720)[vout];' +
        '[0:a]atrim=start=0.000000:end=2.500000,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a0];' +
        'anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=1.500000,asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[a1];' +
        '[a0][a1]concat=n=2:v=0:a=1[aout]',
      '-map', '[vout]', '-map', '[aout]', '-r', '30.000000', '-frames:v', '120',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-c:a', 'aac', '-b:a', '128k', '-progress', 'pipe:1', '-nostats', '/exports/clip.mp4',
    ]
    const build = (speed?: number) =>
      buildClipEncodeFilterGraph({
        ...BASE_INPUT, frameCount: 120, quality: 'medium', hasAudio: true, magnifiers: [],
        segments: [
          { kind: 'play', srcStart: 10, srcEnd: 12.5, ...(speed !== undefined ? { speed } : {}) },
          { kind: 'hold', srcTime: 12.5, duration: 1.5 },
        ],
      })
    expect(build()).toEqual(todays)
    expect(build(1)).toEqual(todays)
  })

  it('leaves a slowed segment with no planned frames out of both concats', () => {
    const args = buildClipEncodeFilterGraph({
      ...BASE_INPUT, frameCount: 60, quality: 'high', hasAudio: true, magnifiers: [],
      segments: [
        { kind: 'play', srcStart: 0, srcEnd: 1 },
        { kind: 'play', srcStart: 1, srcEnd: 1.01, speed: 2 },
        { kind: 'play', srcStart: 1.01, srcEnd: 2 },
      ],
    })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).not.toContain('[v1]')
    expect(filter).not.toContain('[a1]')
    expect(filter).toContain('[v0][v2]concat=n=2:v=1:a=0,tpad=stop_mode=clone:stop=1,fps=30.000000,tpad=stop_mode=clone:stop=60,trim=end_frame=60,setpts=N/(30.000000*TB)[g0]')
    expect(filter).toContain('[g0]concat=n=1:v=1:a=0[vbase0]')
    expect(filter).toContain('[a0][a2]concat=n=2:v=0:a=1[aout]')
  })
})

describe('a freeze inside a speed step', () => {
  // Source frames 30-60 at 2x as the renderer plans them, with a 1 s freeze at
  // frame 41 splitting the constant step [38, 52) into 2 + 5 output frames.
  const split = (grids: boolean): OutputSegment[] => [
    ...toSegments([[0, 30, 1], [30, 32, 1.2], [32, 34, 1.4], [34, 36, 1.6], [36, 38, 1.8]], 30),
    { kind: 'play', srcStart: 38 / 30, srcEnd: 41 / 30, speed: 2, ...(grids ? { grid: { sourceFrames: 14, frames: 7, phase: 0 } } : {}) },
    { kind: 'hold', srcTime: 41 / 30, duration: 1 },
    { kind: 'play', srcStart: 41 / 30, srcEnd: 52 / 30, speed: 2, ...(grids ? { grid: { sourceFrames: 14, frames: 7, phase: 7 } } : {}) },
    ...toSegments([[52, 54, 1.8], [54, 56, 1.6], [56, 58, 1.4], [58, 60, 1.2], [60, 90, 1]], 30),
  ]
  const graphOf = (segments: OutputSegment[]) => {
    const args = buildClipEncodeFilterGraph({ ...BASE_INPUT, frameCount: 108, quality: 'high', segments, hasAudio: false, magnifiers: [] })
    return args[args.indexOf('-filter_complex') + 1]
  }
  // The graph before grids existed.
  const TODAYS = [
    '[0:v]trim=start=0.000000:end=0.983333,setpts=PTS-STARTPTS[v0]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=0.983333:end=1.050000,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*2/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=2,trim=end_frame=2,setpts=N/(30.000000*TB)[v1]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.050000:end=1.116667,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*1/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=1,trim=end_frame=1,setpts=N/(30.000000*TB),tpad=stop_mode=clone:stop=1,settb=AVTB,setpts=N/(60.000000*TB)[v2]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.116667:end=1.183333,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*1/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=1,trim=end_frame=1,setpts=N/(30.000000*TB),tpad=stop_mode=clone:stop=1,settb=AVTB,setpts=N/(60.000000*TB)[v3]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.183333:end=1.250000,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*1/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=1,trim=end_frame=1,setpts=N/(30.000000*TB),tpad=stop_mode=clone:stop=1,settb=AVTB,setpts=N/(60.000000*TB)[v4]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.250000:end=1.350000,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*2/3)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=2,trim=end_frame=2,setpts=N/(30.000000*TB)[v5]',
    '[0:v]trim=start=1.350000:end=1.383333,setpts=PTS-STARTPTS,loop=loop=29:size=1:start=0,setpts=N/(30.000000*TB)[v6]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.350000:end=1.716667,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*5/11)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=5,trim=end_frame=5,setpts=N/(30.000000*TB)[v7]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.716667:end=1.783333,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*2/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=2,trim=end_frame=2,setpts=N/(30.000000*TB)[v8]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.783333:end=1.850000,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*1/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=1,trim=end_frame=1,setpts=N/(30.000000*TB),tpad=stop_mode=clone:stop=1,settb=AVTB,setpts=N/(60.000000*TB)[v9]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.850000:end=1.916667,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*1/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=1,trim=end_frame=1,setpts=N/(30.000000*TB),tpad=stop_mode=clone:stop=1,settb=AVTB,setpts=N/(60.000000*TB)[v10]',
    '[0:v]tpad=stop_mode=clone:stop=-1,trim=start=1.916667:end=1.983333,tpad=stop_mode=clone:stop=1,setpts=ceil((N-0.000001)*2/2)/(30.000000*TB),fps=30.000000,tpad=stop_mode=clone:stop=2,trim=end_frame=2,setpts=N/(30.000000*TB)[v11]',
    '[0:v]trim=start=1.983333:end=2.983333,setpts=PTS-STARTPTS[v12]',
    '[v0]tpad=stop_mode=clone:stop=1,fps=30.000000,tpad=stop_mode=clone:stop=30,trim=end_frame=30,setpts=N/(30.000000*TB)[g0]',
    '[v6]tpad=stop_mode=clone:stop=1,fps=30.000000,tpad=stop_mode=clone:stop=30,trim=end_frame=30,setpts=N/(30.000000*TB)[g6]',
    '[v12]tpad=stop_mode=clone:stop=1,fps=30.000000,tpad=stop_mode=clone:stop=30,trim=end_frame=30,setpts=N/(30.000000*TB)[g12]',
    '[g0][v1][v2][v3][v4][v5][g6][v7][v8][v9][v10][v11][g12]concat=n=13:v=1:a=0[vbase0]',
    '[vbase0]fps=30.000000,tpad=stop_mode=clone:stop_duration=0.5[vbase]',
    '[vbase]scale=trunc(iw/2)*2:trunc(ih/2)*2[vout]',
  ].join(';')

  it('builds today\'s graph, string for string, for segments without a grid', () => {
    expect(graphOf(split(false))).toBe(TODAYS)
  })

  it('shifts the frame-slot expression of the grid segments only', () => {
    const expected = TODAYS
      .replace('setpts=ceil((N-0.000001)*2/3)/(30.000000*TB)', 'setpts=max(0\\,ceil(((N-0.000001)*7-0)/14))/(30.000000*TB)')
      .replace('setpts=ceil((N-0.000001)*5/11)/(30.000000*TB)', 'setpts=max(0\\,ceil(((N-0.000001)*7-7)/14))/(30.000000*TB)')
    expect(expected).not.toBe(TODAYS)
    expect(graphOf(split(true))).toBe(expected)
  })

  it('keeps the grid through frame alignment', () => {
    expect(alignSegmentsToFrames(split(true), 30)[7]).toEqual({ kind: 'play', srcStart: 40.5 / 30, srcEnd: 51.5 / 30, speed: 2, grid: { sourceFrames: 14, frames: 7, phase: 7 } })
  })

  it('accepts a grid of whole numbers and rejects others, naming the segment', () => {
    const withGrid = (grid: unknown) =>
      validateClipEncodeOptions({
        ...validOptions(),
        segments: [{ kind: 'play', srcStart: 0, srcEnd: 1 }, { kind: 'play', srcStart: 1, srcEnd: 3, speed: 2, grid: grid as { sourceFrames: number; frames: number; phase: number } }],
      })
    expect(withGrid({ sourceFrames: 14, frames: 7, phase: 7 })).toBeNull()
    expect(withGrid({ sourceFrames: 14, frames: 7, phase: 0 })).toBeNull()
    for (const bad of [null, 'grid', { sourceFrames: 14, frames: 7, phase: -1 }, { sourceFrames: 0, frames: 7, phase: 0 }, { sourceFrames: 14, frames: 0, phase: 0 }, { sourceFrames: 14.5, frames: 7, phase: 0 }, { sourceFrames: 14, frames: 7, phase: Number.NaN }, { sourceFrames: 14, frames: 7 }]) {
      expect(withGrid(bad)).toMatch(/grid.*segment 1/i)
    }
  })
})

describe('withFilterScript', () => {
  const argsWith = (graph: string) => ['-y', '-i', 'in.mp4', '-filter_complex', graph, '-map', '[vout]', 'out.mp4']

  it('keeps a short graph inline, argv unchanged', () => {
    const args = argsWith('[0:v]null[vout]')
    expect(withFilterScript(args, '/tmp/job/filter_graph.txt')).toEqual({ args, script: null })
  })

  it('moves a graph longer than the threshold into a script file', () => {
    const graph = '[0:v]null[vout];' + 'x'.repeat(MAX_INLINE_FILTER_GRAPH)
    expect(MAX_INLINE_FILTER_GRAPH).toBeLessThan(32_767 / 2)
    expect(withFilterScript(argsWith(graph), '/tmp/job/filter_graph.txt')).toEqual({
      args: ['-y', '-i', 'in.mp4', '-filter_complex_script', '/tmp/job/filter_graph.txt', '-map', '[vout]', 'out.mp4'],
      script: graph,
    })
  })
})

// ---------------------------------------------------------------------------
// buildOverlayConcatList
// ---------------------------------------------------------------------------

describe('buildOverlayConcatList', () => {
  it('writes one file/duration pair per span, plus the last file repeated with no duration', () => {
    const overlayPaths = ['/tmp/job/overlay_0.png', '/tmp/job/overlay_1.png']
    const spans: OverlaySpan[] = [
      { overlayIndex: 0, frameStart: 0, frameCount: 45 },
      { overlayIndex: 1, frameStart: 45, frameCount: 90 },
    ]
    const list = buildOverlayConcatList(spans, overlayPaths, 30)
    expect(list).toBe(
      "file 'overlay_0.png'\n" +
        'duration 1.500000\n' +
        "file 'overlay_1.png'\n" +
        'duration 3.000000\n' +
        "file 'overlay_1.png'\n"
    )
  })

  it('produces an empty string for no spans', () => {
    expect(buildOverlayConcatList([], [], 30)).toBe('\n')
  })
})

// ---------------------------------------------------------------------------
// validateClipEncodeOptions
// ---------------------------------------------------------------------------

function validOptions(): ClipEncodeStartOptions {
  return {
    outputPath: '/exports/clip.mp4',
    sourcePath: '/videos/game.mp4',
    width: 1920,
    height: 1080,
    fps: 30,
    frameCount: 90,
    quality: 'medium',
    segments: [{ kind: 'play', srcStart: 0, srcEnd: 3 }],
  }
}

describe('validateClipEncodeOptions', () => {
  it('only accepts MP4 or GIF, caps GIF fps, and keeps reel parts as MP4', () => {
    expect(validateClipEncodeOptions({ ...validOptions(), format: 'gif', fps: 15 })).toBeNull()
    expect(validateClipEncodeOptions({ ...validOptions(), format: 'gif', fps: 30 })).toMatch(/frame rate/i)
    expect(validateClipEncodeOptions({ ...validOptions(), format: 'gif', fps: 15, reel: { reelId: 'r', keep: false } })).toMatch(/MP4/)
    // @ts-expect-error deliberately invalid for the test
    expect(validateClipEncodeOptions({ ...validOptions(), format: 'avi' })).toMatch(/format/i)
  })

  it('refuses voice that starts after the end of the output', () => {
    const track = (outStart: number) => ({ recording: 0, offset: 0, outStart, duration: 1, exact: false })
    const voice = (outStart: number, windowStart: number) => ({
      recordings: [new Uint8Array([1])],
      tracks: [track(outStart)],
      duckWindows: [{ start: windowStart, end: windowStart + 1 }],
      duckGain: 0.25,
    })
    expect(validateClipEncodeOptions({ ...validOptions(), voice: voice(2, 2) })).toBeNull()
    expect(validateClipEncodeOptions({ ...validOptions(), voice: voice(3.5, 1) })).toMatch(/after the end/i)
    expect(validateClipEncodeOptions({ ...validOptions(), voice: voice(1, 3.5) })).toMatch(/after the end/i)
  })

  it('accepts well-formed options', () => {
    expect(validateClipEncodeOptions(validOptions())).toBeNull()
  })

  it('rejects non-finite/zero/huge width, height, fps and frameCount', () => {
    expect(validateClipEncodeOptions({ ...validOptions(), width: 0 })).toMatch(/width/i)
    expect(validateClipEncodeOptions({ ...validOptions(), height: Number.NaN })).toMatch(/height/i)
    expect(validateClipEncodeOptions({ ...validOptions(), fps: -1 })).toMatch(/fps/i)
    expect(validateClipEncodeOptions({ ...validOptions(), fps: 10000 })).toMatch(/fps/i)
    expect(validateClipEncodeOptions({ ...validOptions(), frameCount: 0 })).toMatch(/frame count/i)
    expect(validateClipEncodeOptions({ ...validOptions(), frameCount: 1.5 })).toMatch(/frame count/i)
  })

  it('rejects empty or malformed segments', () => {
    expect(validateClipEncodeOptions({ ...validOptions(), segments: [] })).toMatch(/segments/i)
    expect(
      validateClipEncodeOptions({
        ...validOptions(),
        segments: [{ kind: 'play', srcStart: 5, srcEnd: 5 }],
      })
    ).toMatch(/play segment/i)
    expect(
      validateClipEncodeOptions({
        ...validOptions(),
        segments: [{ kind: 'hold', srcTime: 0, duration: 0 }],
      })
    ).toMatch(/hold segment/i)
  })

  it('accepts a play speed in [0.1, 4] and rejects others, naming the segment', () => {
    const withSpeed = (speed: unknown) =>
      validateClipEncodeOptions({
        ...validOptions(),
        segments: [{ kind: 'play', srcStart: 0, srcEnd: 1 }, { kind: 'play', srcStart: 1, srcEnd: 3, speed: speed as number }],
      })
    expect(withSpeed(0.5)).toBeNull()
    expect(withSpeed(0.1)).toBeNull()
    expect(withSpeed(4)).toBeNull()
    for (const bad of [0, 5, Number.NaN, 'fast']) {
      expect(withSpeed(bad)).toMatch(/speed.*segment 1|segment 1.*speed/i)
    }
  })

  it('rejects unknown quality and empty paths', () => {
    // @ts-expect-error deliberately invalid for the test
    expect(validateClipEncodeOptions({ ...validOptions(), quality: 'ultra' })).toMatch(/quality/i)
    expect(validateClipEncodeOptions({ ...validOptions(), outputPath: '' })).toMatch(/output path/i)
    expect(validateClipEncodeOptions({ ...validOptions(), sourcePath: '' })).toMatch(/source path/i)
  })
})

// ---------------------------------------------------------------------------
// validateOverlaySpans / validateMagnifierOps
// ---------------------------------------------------------------------------

describe('validateOverlaySpans', () => {
  it('accepts an empty span list', () => {
    expect(validateOverlaySpans([], 0, 100)).toBeNull()
  })

  it('accepts contiguous spans covering exactly the frame count', () => {
    const spans: OverlaySpan[] = [
      { overlayIndex: 0, frameStart: 0, frameCount: 40 },
      { overlayIndex: 1, frameStart: 40, frameCount: 60 },
    ]
    expect(validateOverlaySpans(spans, 2, 100)).toBeNull()
  })

  it('rejects an out-of-range overlay index', () => {
    const spans: OverlaySpan[] = [{ overlayIndex: 2, frameStart: 0, frameCount: 100 }]
    expect(validateOverlaySpans(spans, 2, 100)).toMatch(/overlay index/i)
  })

  it('rejects a gap between spans', () => {
    const spans: OverlaySpan[] = [
      { overlayIndex: 0, frameStart: 0, frameCount: 40 },
      { overlayIndex: 0, frameStart: 50, frameCount: 50 },
    ]
    expect(validateOverlaySpans(spans, 1, 100)).toMatch(/contiguous/i)
  })

  it('rejects spans that do not cover the whole frame count', () => {
    const spans: OverlaySpan[] = [{ overlayIndex: 0, frameStart: 0, frameCount: 40 }]
    expect(validateOverlaySpans(spans, 1, 100)).toMatch(/frame count/i)
  })
})

describe('validateMagnifierOps', () => {
  const width = 1920
  const height = 1080

  function validOp(): MagnifierOp {
    return {
      sourceRect: { x: 100, y: 100, width: 80, height: 80 },
      destCircle: { centerX: 500, centerY: 300, radius: 60 },
      enable: [{ start: 0, end: 1 }],
    }
  }

  it('accepts an empty magnifier list', () => {
    expect(validateMagnifierOps([], width, height, 10)).toBeNull()
  })

  it('accepts a well-formed op', () => {
    expect(validateMagnifierOps([validOp()], width, height, 10)).toBeNull()
  })

  it('rejects a source rect outside the frame', () => {
    const op = { ...validOp(), sourceRect: { x: 1900, y: 0, width: 100, height: 100 } }
    expect(validateMagnifierOps([op], width, height, 10)).toMatch(/source rect/i)
  })

  it('rejects a non-positive radius', () => {
    const op = { ...validOp(), destCircle: { ...validOp().destCircle, radius: 0 } }
    expect(validateMagnifierOps([op], width, height, 10)).toMatch(/radius/i)
  })

  it('rejects an empty enable window list', () => {
    const op = { ...validOp(), enable: [] }
    expect(validateMagnifierOps([op], width, height, 10)).toMatch(/enable window/i)
  })

  it('rejects an enable window past the job duration', () => {
    const op = { ...validOp(), enable: [{ start: 0, end: 999 }] }
    expect(validateMagnifierOps([op], width, height, 10)).toMatch(/out of range/i)
  })
})

// ---------------------------------------------------------------------------
// End-to-end: real ffmpeg, no ipcMain — startClipEncodeJob/addOverlayToJob/
// runClipEncodeJob directly. 4s 1080p30 source, a 0.5s hold, two overlay
// PNGs (one transparent, one with an opaque red box) and one magnifier op.
// ---------------------------------------------------------------------------

function resolveFfmpegForTest(): string | null {
  try {
    const candidate = getFfmpegBinaryPath()
    const probe = spawnSync(candidate, ['-version'])
    if (probe.status === 0) return candidate
  } catch {
    // fall through to system ffmpeg
  }
  const system = spawnSync('ffmpeg', ['-version'])
  return system.status === 0 ? 'ffmpeg' : null
}

function run(bin: string, args: string[]): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args)
    const chunks: Buffer[] = []
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => chunks.push(d))
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(chunks), stderr }))
  })
}

/**
 * Reads one RGB pixel at (x, y) at time `t` from `filePath`. Crops a 2x2
 * block rather than 1x1: yuv420p needs even width/height for chroma
 * subsampling, and cropping to an odd 1x1 size fails to configure the
 * filter ("Invalid too big or non positive size").
 */
async function samplePixel(bin: string, filePath: string, t: number, x: number, y: number): Promise<[number, number, number]> {
  const { stdout } = await run(bin, [
    '-ss', t.toFixed(6),
    '-i', filePath,
    '-vf', `crop=2:2:${x}:${y}`,
    '-frames:v', '1',
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    '-',
  ])
  if (stdout.length < 3) throw new Error(`samplePixel got ${stdout.length} bytes, expected at least 3`)
  return [stdout[0], stdout[1], stdout[2]]
}

const ffmpegPath = resolveFfmpegForTest()
const describeIfFfmpeg = ffmpegPath ? describe : describe.skip

describeIfFfmpeg('clip encode job (end-to-end with real ffmpeg)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clip-export-e2e-'))
  const sourcePath = path.join(tmpDir, 'source.mp4')
  const outputPath = path.join(tmpDir, 'output.mp4')

  const WIDTH = 1920
  const HEIGHT = 1080
  const FPS = 30

  afterAll(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  it.each(['mp4', 'gif'] as const)('burns timed annotations into %s across a trimmed range and freeze, at a different output fps', async (format) => {
    const bin = ffmpegPath as string
    const source = path.join(tmpDir, `blue-${format}.mp4`)
    const output = path.join(tmpDir, `annotated.${format}`)
    const width = 320
    const height = 180
    const fps = format === 'gif' ? 10 : 24
    const generated = spawnSync(bin, [
      '-y', '-f', 'lavfi', '-i', `color=blue:size=${width}x${height}:rate=30:duration=4`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
    ])
    expect(generated.status).toBe(0)
    const started = await startClipEncodeJob({
      outputPath: output, sourcePath: source, width, height, fps, format,
      frameCount: Math.round(2.5 * fps), quality: 'high',
      segments: [
        { kind: 'play', srcStart: 1, srcEnd: 2 },
        { kind: 'hold', srcTime: 2, duration: 0.5 },
        { kind: 'play', srcStart: 2, srcEnd: 3 },
      ],
    }, true, 30)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const clear = await addOverlayToJob(started.jobId, Buffer.alloc(width * height * 4))
    const red = Buffer.alloc(width * height * 4)
    for (let y = 40; y < 100; y++) {
      for (let x = 40; x < 100; x++) {
        red[(y * width + x) * 4] = 255
        red[(y * width + x) * 4 + 3] = 255
      }
    }
    const drawing = await addOverlayToJob(started.jobId, red)
    expect(clear.ok && drawing.ok).toBe(true)
    if (!clear.ok || !drawing.ok) return
    const result = await runClipEncodeJob(started.jobId, {
      magnifiers: [],
      spans: [
        { overlayIndex: clear.index, frameStart: 0, frameCount: fps / 2 },
        { overlayIndex: drawing.index, frameStart: fps / 2, frameCount: fps * 1.5 },
        { overlayIndex: clear.index, frameStart: fps * 2, frameCount: fps / 2 },
      ],
    }, bin)
    expect(result, result.error).toEqual({ success: true })
    const probe = await probeVideo(output, bin)
    expect(probe).not.toHaveProperty('error')
    if ('error' in probe) return
    expect(probe.width).toBe(width)
    expect(probe.height).toBe(height)
    expect(probe.fps).toBe(fps)
    expect(probe.duration).toBeCloseTo(2.5, 1)
    expect(probe.hasAudio).toBe(format === 'mp4')
    for (const time of [0.2, 2.3]) {
      const pixel = await samplePixel(bin, output, time, 70, 70)
      expect(pixel[2]).toBeGreaterThan(200)
      expect(pixel[0]).toBeLessThan(60)
    }
    for (const time of [0.8, 1.3]) {
      const pixel = await samplePixel(bin, output, time, 70, 70)
      expect(pixel[0]).toBeGreaterThan(200)
      expect(pixel[2]).toBeLessThan(60)
    }
  }, 30_000)

  it('generates fixtures, runs the job API directly, and produces a frame/pixel-accurate composite', async () => {
    const bin = ffmpegPath as string

    // 4s, 1080p30 test source with a sine-wave audio track.
    const genSource = spawnSync(bin, [
      '-y',
      '-f', 'lavfi', '-i', `testsrc=size=${WIDTH}x${HEIGHT}:rate=${FPS}:duration=4`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest',
      sourcePath,
    ])
    expect(genSource.status).toBe(0)

    // Overlays are raw RGBA, as the renderer sends them. Overlay 0: fully
    // transparent. Overlay 1: transparent with an opaque red box at (50,50)-(149,149).
    const transparentRgba = Buffer.alloc(WIDTH * HEIGHT * 4)
    const redBoxRgba = Buffer.alloc(WIDTH * HEIGHT * 4)
    for (let y = 50; y < 150; y++) {
      for (let x = 50; x < 150; x++) {
        const i = (y * WIDTH + x) * 4
        redBoxRgba[i] = 255
        redBoxRgba[i + 3] = 255
      }
    }

    // Timeline: play [0,2) -> hold at 2 for 0.5s -> play [2,4). Total 4.5s @ 30fps = 135 frames.
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 2 },
      { kind: 'hold', srcTime: 2, duration: 0.5 },
      { kind: 'play', srcStart: 2, srcEnd: 4 },
    ]
    const frameCount = 135

    const options: ClipEncodeStartOptions = {
      outputPath,
      sourcePath,
      width: WIDTH,
      height: HEIGHT,
      fps: FPS,
      frameCount,
      quality: 'high',
      segments,
    }

    const started = await startClipEncodeJob(options, true)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const { jobId } = started

    const overlay0 = await addOverlayToJob(jobId, transparentRgba)
    expect(overlay0.ok).toBe(true)
    const overlay1 = await addOverlayToJob(jobId, redBoxRgba)
    expect(overlay1.ok).toBe(true)
    if (!overlay0.ok || !overlay1.ok) return

    // First 45 frames (1.5s) transparent; remaining 90 frames (3s) show the red box.
    const spans: OverlaySpan[] = [
      { overlayIndex: overlay0.index, frameStart: 0, frameCount: 45 },
      { overlayIndex: overlay1.index, frameStart: 45, frameCount: 90 },
    ]

    // One magnifier, enabled for the whole clip, cropping (200,200)-(300,300) onto a
    // circle centered at (1000,540) r=100 — a region whose content clearly differs
    // from the untouched source pixel at that same destination location.
    const magnifiers: MagnifierOp[] = [
      {
        sourceRect: { x: 200, y: 200, width: 100, height: 100 },
        destCircle: { centerX: 1000, centerY: 540, radius: 100 },
        enable: [{ start: 0, end: 4.5 }],
      },
    ]

    const progressUpdates: number[] = []
    const start = Date.now()
    const result = await runClipEncodeJob(jobId, { spans, magnifiers }, bin, (percent) => {
      progressUpdates.push(percent)
    })
    const elapsedSeconds = (Date.now() - start) / 1000

    expect(result.success).toBe(true)
    expect(progressUpdates.length).toBeGreaterThan(0)
    expect(progressUpdates[progressUpdates.length - 1]).toBe(100)

    const stat = await fsp.stat(outputPath)
    expect(stat.size).toBeGreaterThan(0)

    const probe = await probeVideo(outputPath, bin)
    expect(probe).not.toHaveProperty('error')
    if ('duration' in probe) {
      // 4.5s +/- 1 frame @ 30fps.
      expect(probe.duration).toBeGreaterThan(4.5 - 1 / FPS - 0.02)
      expect(probe.duration).toBeLessThan(4.5 + 1 / FPS + 0.02)
      expect(probe.hasAudio).toBe(true)
      expect(probe.width).toBe(WIDTH)
      expect(probe.height).toBe(HEIGHT)
    }

    console.log(
      `[clipExport e2e] encoded ${frameCount} frames of ${WIDTH}x${HEIGHT} in ${elapsedSeconds.toFixed(2)}s ` +
        `(${(frameCount / elapsedSeconds).toFixed(1)} fps)`
    )

    // Pixel check 1: the red-box overlay only appears within its span.
    // Box covers (50,50)-(150,150); sample its center (100,100).
    const beforeSpan = await samplePixel(bin, outputPath, 0.5, 100, 100)
    const afterSpan = await samplePixel(bin, outputPath, 3.0, 100, 100)
    expect(afterSpan[0]).toBeGreaterThan(200)
    expect(afterSpan[1]).toBeLessThan(60)
    expect(afterSpan[2]).toBeLessThan(60)
    // Before the span, the box has not been composited in: not the same solid red.
    expect(beforeSpan[0] > 200 && beforeSpan[1] < 60 && beforeSpan[2] < 60).toBe(false)

    // Pixel check 2: the magnifier's destination shows cropped content, not the
    // untouched source frame — sample during the first `play` segment, where
    // output time == source time, so the source video at the same instant is a
    // fair, directly comparable baseline.
    const magnifiedPixel = await samplePixel(bin, outputPath, 0.5, 1000, 540)
    const sourcePixelAtSameSpot = await samplePixel(bin, sourcePath, 0.5, 1000, 540)
    expect(magnifiedPixel).not.toEqual(sourcePixelAtSameSpot)
  }, 120_000)

  it('encodes a 0.5 speed region with its exact frame count, the right source frames and matching audio', async () => {
    const bin = ffmpegPath as string
    const source = path.join(tmpDir, 'numbered.mp4')
    const output = path.join(tmpDir, 'slowed.mp4')
    // Each frame shows its own index in binary: 8 columns, white = bit set.
    const W = 128
    const H = 32
    const generated = spawnSync(bin, [
      '-y', '-f', 'lavfi', '-i',
      `color=black:size=${W}x${H}:rate=30:duration=4,format=gray,geq=lum='if(mod(floor(N/pow(2\\,floor(X*8/W)))\\,2)\\,235\\,16)'`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
    ])
    expect(generated.status, generated.stderr.toString()).toBe(0)
    const frameIds = (file: string): number[] => {
      const decoded = spawnSync(bin, ['-v', 'error', '-i', file, '-map', '0:v', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 })
      const ids: number[] = []
      for (let k = 0; k < decoded.stdout.length / (W * H); k++) {
        let id = 0
        for (let bit = 0; bit < 8; bit++) {
          if (decoded.stdout[k * W * H + (H / 2) * W + bit * (W / 8) + W / 16] > 128) id |= 1 << bit
        }
        ids.push(id)
      }
      return ids
    }
    expect(frameIds(source).slice(0, 5)).toEqual([0, 1, 2, 3, 4])

    const frameCount = 150 // SLOW_CASE: 30 + 60 + 30 + 30
    const started = await startClipEncodeJob({
      outputPath: output, sourcePath: source, width: W, height: H, fps: 30,
      frameCount, quality: 'high', segments: SLOW_CASE,
    }, true, 30)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const result = await runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
    expect(result, result.error).toEqual({ success: true })

    const ids = frameIds(output)
    expect(ids).toHaveLength(frameCount)
    const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k)
    expect(ids).toEqual([
      ...range(30, 60),
      ...range(0, 60).map((j) => 60 + Math.floor(j / 2)),
      ...Array(30).fill(90),
      ...range(90, 120),
    ])
    // Middle of the slow section: output frame 60 is source frame 75.
    expect(ids[60]).toBe(75)

    const audio = spawnSync(bin, ['-v', 'error', '-i', output, '-map', '0:a', '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1 << 26 })
    const audioSeconds = audio.stdout.length / 2 / 48000
    expect(Math.abs(audioSeconds - frameCount / 30)).toBeLessThanOrEqual(1 / 30)
  }, 60_000)

  // 6 s at 30 fps, 160x32, with audio; each frame shows its own index in binary.
  const numberedSource = (): string => {
    const source = path.join(tmpDir, 'numbered10.mp4')
    if (!fs.existsSync(source)) {
      const generated = spawnSync(ffmpegPath as string, [
        '-y', '-f', 'lavfi', '-i',
        `color=black:size=160x32:rate=30:duration=6,format=gray,geq=lum='if(mod(floor(N/pow(2\\,floor(X*10/W)))\\,2)\\,235\\,16)'`,
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '1', '-c:a', 'aac', '-shortest', source,
      ])
      expect(generated.status, generated.stderr.toString()).toBe(0)
    }
    return source
  }

  describe('speed ramps decode to exactly the planned source frames', () => {
    const W = 160
    const H = 32
    // Each frame shows its own index in binary: 10 columns, white = bit set.
    const frameIds = (file: string): number[] => {
      const decoded = spawnSync(ffmpegPath as string, ['-v', 'error', '-i', file, '-map', '0:v', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 27 })
      const ids: number[] = []
      for (let k = 0; k < decoded.stdout.length / (W * H); k++) {
        let id = 0
        for (let bit = 0; bit < 10; bit++) {
          if (decoded.stdout[k * W * H + (H / 2) * W + bit * (W / 10) + W / 20] > 128) id |= 1 << bit
        }
        ids.push(id)
      }
      return ids
    }

    it.each([
      ['0.5', 30, 'mp4'], ['0.5', 60, 'mp4'], ['0.5', 15, 'gif'],
      ['2', 30, 'mp4'], ['2', 15, 'gif'],
      ['0.25', 30, 'mp4'], ['0.75', 30, 'mp4'],
      ['from0', 30, 'mp4'], ['cut', 30, 'mp4'], ['cut', 15, 'gif'], ['odd', 15, 'gif'],
    ] as const)('case %s at %i fps %s', async (name, fps, format) => {
      const bin = ffmpegPath as string
      const source = numberedSource()
      const planned = plannedSourceFrames(SPEED_CASES[name], fps, 30)
      const output = path.join(tmpDir, `ramp-${name}-${fps}.${format}`)
      const started = await startClipEncodeJob({
        outputPath: output, sourcePath: source, width: W, height: H, fps, format,
        frameCount: planned.length, quality: 'high', segments: toSegments(SPEED_CASES[name], 30),
      }, true, 30)
      expect(started.ok).toBe(true)
      if (!started.ok) return
      const result = await runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
      expect(result, result.error).toEqual({ success: true })
      expect(frameIds(output)).toEqual(planned)
      if (format === 'mp4') {
        const audio = spawnSync(bin, ['-v', 'error', '-i', output, '-map', '0:a', '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1 << 26 })
        expect(Math.abs(audio.stdout.length / 2 / 48000 - planned.length / fps)).toBeLessThanOrEqual(1 / fps)
      }
    }, 60_000)

    // A 2x region over source frames 30-60 with a freeze inside its constant
    // step [38, 52), as the renderer plans it, and the source frame of every
    // output frame by frameSourceTimes. Twin of FREEZE_CASES in
    // src/export/outputTimeline.test.ts; keep the two in step. At 15 fps the
    // grid needs a non-zero phase on the piece before the freeze.
    const freezeCase = (hold: number, duration: number, before: SpeedGrid, after: SpeedGrid): OutputSegment[] => [
      ...toSegments([[0, 30, 1], [30, 32, 1.2], [32, 34, 1.4], [34, 36, 1.6], [36, 38, 1.8]], 30),
      { kind: 'play', srcStart: 38 / 30, srcEnd: hold / 30, speed: 2, grid: before },
      { kind: 'hold', srcTime: hold / 30, duration },
      { kind: 'play', srcStart: hold / 30, srcEnd: 52 / 30, speed: 2, grid: after },
      ...toSegments([[52, 54, 1.8], [54, 56, 1.6], [56, 58, 1.4], [58, 60, 1.2], [60, 90, 1]], 30),
    ]
    const range = (from: number, to: number, step = 1) => Array.from({ length: Math.ceil((to - from) / step) }, (_, k) => from + k * step)
    it.each([
      {
        name: 'at 41 for 1 s, 30 fps mp4', fps: 30, format: 'mp4',
        segments: freezeCase(41, 1, { sourceFrames: 14, frames: 7, phase: 0 }, { sourceFrames: 14, frames: 7, phase: 7 }),
        planned: [...range(0, 33), 34, 36, 38, 40, ...Array(30).fill(41), 42, 44, 46, 48, 50, 52, 53, 54, 56, 58, 59, ...range(60, 90)],
      },
      {
        name: 'at 43 for 0.3 s, 15 fps gif', fps: 15, format: 'gif',
        segments: freezeCase(43, 0.3, { sourceFrames: 14, frames: 4, phase: 6 }, { sourceFrames: 14, frames: 4, phase: 0 }),
        planned: [...range(0, 33, 2), 36, 39, ...Array(5).fill(43), 46, 50, 54, 56, ...range(60, 90, 2)],
      },
    ] as const)('freeze inside a 2x step $name', async ({ fps, format, segments, planned }) => {
      const bin = ffmpegPath as string
      const output = path.join(tmpDir, `freeze-${fps}.${format}`)
      const started = await startClipEncodeJob({
        outputPath: output, sourcePath: numberedSource(), width: W, height: H, fps, format,
        frameCount: planned.length, quality: 'high', segments,
      }, true, 30)
      expect(started.ok).toBe(true)
      if (!started.ok) return
      const result = await runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
      expect(result, result.error).toEqual({ success: true })
      expect(frameIds(output)).toEqual(planned)
    }, 60_000)
  })

  it('exports a graph too long for one command-line argument through a filter script', async () => {
    const bin = ffmpegPath as string
    const source = numberedSource()
    // 60 two-frame speed segments alternating 0.5 and 2: well over the inline limit.
    const frames: FrameSegment[] = Array.from({ length: 60 }, (_, k) => [30 + 2 * k, 32 + 2 * k, k % 2 === 0 ? 0.5 : 2])
    const segments = toSegments(frames, 30)
    const planned = plannedSourceFrames(frames, 30, 30)
    const graph = buildClipEncodeFilterGraph({ ...BASE_INPUT, sourcePath: source, sourceFps: 30, frameCount: planned.length, quality: 'high', segments, hasAudio: true, magnifiers: [] })
    expect(graph[graph.indexOf('-filter_complex') + 1].length).toBeGreaterThan(MAX_INLINE_FILTER_GRAPH)
    const output = path.join(tmpDir, 'long-graph.mp4')
    const started = await startClipEncodeJob({
      outputPath: output, sourcePath: source, width: 160, height: 32, fps: 30,
      frameCount: planned.length, quality: 'high', segments,
    }, true, 30)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const result = await runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
    expect(result, result.error).toEqual({ success: true })
    const decoded = spawnSync(bin, ['-v', 'error', '-i', output, '-map', '0:v', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 })
    const ids: number[] = []
    for (let k = 0; k < decoded.stdout.length / (160 * 32); k++) {
      let id = 0
      for (let bit = 0; bit < 10; bit++) if (decoded.stdout[k * 160 * 32 + 16 * 160 + bit * 16 + 8] > 128) id |= 1 << bit
      ids.push(id)
    }
    expect(ids).toEqual(planned)
  }, 60_000)

  it('cancel kills ffmpeg mid-run and removes the partial output file', async () => {
    const bin = ffmpegPath as string
    const cancelOutputPath = path.join(tmpDir, 'cancelled.mp4')
    const options: ClipEncodeStartOptions = {
      outputPath: cancelOutputPath,
      sourcePath,
      width: WIDTH,
      height: HEIGHT,
      fps: FPS,
      frameCount: FPS * 4,
      quality: 'low',
      segments: [{ kind: 'play', srcStart: 0, srcEnd: 4 }],
    }
    const started = await startClipEncodeJob(options, true)
    expect(started.ok).toBe(true)
    if (!started.ok) return

    const runPromise = runClipEncodeJob(started.jobId, { spans: [], magnifiers: [] }, bin)
    // Give ffmpeg a moment to actually start writing before cancelling.
    await new Promise((resolve) => setTimeout(resolve, 150))
    await cancelClipEncodeJob(started.jobId)

    const result = await runPromise
    expect(result.success).toBe(false)

    await expect(fsp.stat(cancelOutputPath)).rejects.toThrow()
  }, 30_000)
})

describe('voice temp files', () => {
  it('cancelling a job removes the temp dir holding its voice audio', async () => {
    const replayDirs = () => new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('replay-clip-')))
    const before = replayDirs()
    const started = await startClipEncodeJob({
      ...validOptions(),
      voice: { recordings: [new Uint8Array([1, 2, 3])], tracks: [{ recording: 0, offset: 0, outStart: 0, duration: 1, exact: false }], duckWindows: [], duckGain: 0.25 },
    }, true)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const created = Array.from(replayDirs()).filter((name) => !before.has(name))
    expect(created).toHaveLength(1)
    const dir = path.join(os.tmpdir(), created[0])
    expect(fs.readdirSync(dir)).toContain('voice-0.webm')
    await cancelClipEncodeJob(started.jobId)
    expect(fs.existsSync(dir)).toBe(false)
  })

  it('writes one temp file per recording, however many tracks use it', async () => {
    const replayDirs = () => new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('replay-clip-')))
    const before = replayDirs()
    const run = (recording: number, offset: number, outStart: number) => ({ recording, offset, outStart, duration: 0.5, exact: true })
    const started = await startClipEncodeJob({
      ...validOptions(),
      voice: { recordings: [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])], tracks: [run(0, 0, 0), run(1, 0, 0.5), run(0, 1, 1.5)], duckWindows: [], duckGain: 0.25 },
    }, true)
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const created = Array.from(replayDirs()).filter((name) => !before.has(name))
    expect(created).toHaveLength(1)
    const dir = path.join(os.tmpdir(), created[0])
    expect(fs.readdirSync(dir).filter((name) => name.startsWith('voice-')).sort()).toEqual(['voice-0.webm', 'voice-1.webm'])
    expect(Array.from(fs.readFileSync(path.join(dir, 'voice-0.webm')))).toEqual([1, 2, 3])
    expect(Array.from(fs.readFileSync(path.join(dir, 'voice-1.webm')))).toEqual([4, 5])
    await cancelClipEncodeJob(started.jobId)
  })
})

describe('encodeRgbaPng', () => {
  it('produces a PNG that ffmpeg decodes back to the same pixels', () => {
    if (!ffmpegPath || !fs.existsSync(ffmpegPath)) return
    const w = 3
    const h = 2
    const rgba = Buffer.from([
      255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0,
      10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120,
    ])
    const png = encodeRgbaPng(w, h, rgba)
    const decoded = spawnSync(ffmpegPath, ['-v', 'error', '-f', 'png_pipe', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input: png })
    expect(decoded.status).toBe(0)
    expect(Buffer.from(decoded.stdout).equals(rgba)).toBe(true)
  })
})
