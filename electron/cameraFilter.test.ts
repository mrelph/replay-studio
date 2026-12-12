import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { cameraAt, cameraRange, wide } from '../src/utils/camera'
import { getFfmpegBinaryPath } from './ffmpegExport'
import { cameraFilter } from './cameraFilter'
import { segmentFrameCountsForBuilder } from './clipExport'
import type { OutputSegment } from '../src/types/clip'

const shots = [wide, { ...wide, time: 1, x: 0.75, zoom: 2 }, { ...wide, time: 2 }]
describe('camera framing', () => {
  it('keeps both bracketing shots for a trimmed move', () => {
    const copy = cameraRange(shots, 0.2, 0.8).map(k => ({ ...k, time: k.time - 0.2 }))
    expect(cameraAt(copy, 0.3).zoom).toBeCloseTo(4 / 3)
    expect(cameraAt(copy, 0.3).x).toBeCloseTo(0.625)
  })

  it('keeps the same crop through a freeze then travels back at half speed in ffmpeg', () => {
    const segments: OutputSegment[] = [
      { kind: 'play', srcStart: 0, srcEnd: 1 },
      { kind: 'hold', srcTime: 1, duration: 1 },
      { kind: 'play', srcStart: 1, srcEnd: 2, speed: 0.5 },
    ]
    const filter = cameraFilter(shots, segments, segmentFrameCountsForBuilder(segments, 10))!
    const encoded = spawnSync(getFfmpegBinaryPath(), [
      '-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=size=160x90:rate=10:duration=4,geq=lum=X:cb=128:cr=128',
      '-vf', filter, '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-',
    ], { maxBuffer: 2000000 })
    expect(encoded.status, encoded.stderr.toString()).toBe(0)
    for (let frame = 0; frame < 40; frame++) {
      const time = frame < 10 ? frame / 10 : frame < 20 ? 1 : 1 + (frame - 20) / 20
      const pose = cameraAt(shots, time)
      const pixel = encoded.stdout[frame * 160 * 90 * 1.5 + 40 * 160 + 40]
      expect(Math.abs(pixel - (pose.x - 0.25 / pose.zoom) * 160), 'frame ' + frame).toBeLessThan(2)
    }
  })
})
