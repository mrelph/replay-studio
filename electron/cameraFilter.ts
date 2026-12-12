import type { OutputSegment } from '../src/types/clip'
import { cameraRange, normalizeCamera, wide, type CameraKey } from '../src/utils/camera'

// FFmpeg's perspective filter evaluates the source coordinates of each
// output corner per frame. Use a balanced lookup so a long game doesn't
// exceed its expression parser's nesting limit.
interface Piece { start: number; value: string }
function lookup(pieces: Piece[], clock: string): string {
  if (pieces.length === 1) return pieces[0].value
  const mid = Math.floor(pieces.length / 2)
  return `if(lt(${clock},${pieces[mid].start}),${lookup(pieces.slice(0, mid), clock)},${lookup(pieces.slice(mid), clock)})`
}

export function cameraFilter(keys: CameraKey[], segments: OutputSegment[], counts: number[]): string | null {
  // perspective counts the first input picture as 1.
  const clock: Piece[] = []
  let frame = 1
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    if (!counts[i]) continue
    const value = segment.kind === 'hold' ? String(segment.srcTime)
      : `${segment.srcStart}+(in-${frame})*${(segment.srcEnd - segment.srcStart) / counts[i]}`
    clock.push({ start: frame, value })
    frame += counts[i]
  }
  if (!clock.length || !keys.length) return null
  const first = segments[0]
  const last = segments[segments.length - 1]
  const relevant = cameraRange(keys, first.kind === 'play' ? first.srcStart : first.srcTime,
    last.kind === 'play' ? last.srcEnd : last.srcTime).map(normalizeCamera)
  if (relevant.every(k => k.zoom === 1)) return null
  const sourceTime = lookup(clock, 'in')
  function edge(axis: 'x' | 'y', sign: number) {
    const coord = (k: CameraKey) => k[axis] + sign * 0.5 / k.zoom
    const pieces = [{ start: -Infinity, value: String(coord(wide)) }]
    relevant.forEach((a, i) => {
      const b = relevant[i + 1]
      let value = String(coord(a))
      if (b && b.ease !== 'cut' && coord(a) !== coord(b)) {
        const u = `(ld(0)-(${a.time}))/${b.time - a.time}`
        const t = b.ease === 'smooth' ? `(st(1,${u});ld(1)*ld(1)*(3-2*ld(1)))` : `(${u})`
        value += `+(${coord(b) - coord(a)})*${t}`
      }
      pieces.push({ start: a.time, value })
    })
    return `'st(0,${sourceTime});${axis === 'x' ? 'W' : 'H'}*(${lookup(pieces, 'ld(0)')})'`
  }
  const left = edge('x', -1), right = edge('x', 1)
  const top = edge('y', -1), bottom = edge('y', 1)
  return `perspective=eval=frame:x0=${left}:x1=${right}:x2=${left}:x3=${right}:y0=${top}:y1=${top}:y2=${bottom}:y3=${bottom}`
}
