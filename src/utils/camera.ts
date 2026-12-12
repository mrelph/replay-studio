/** Source-time keyframes. Interpolate crop edges so even a pan along
 * the boards never reveals pixels beyond the picture. */
export interface CameraKey {
  time: number
  x: number
  y: number
  zoom: number
  ease: 'smooth' | 'linear' | 'cut'
}
export const wide: CameraKey = { time: 0, x: 0.5, y: 0.5, zoom: 1, ease: 'smooth' }
export const MAX_CAMERA_KEYS = 256

export function normalizeCamera(key: CameraKey): CameraKey {
  const zoom = Math.min(5, Math.max(1, key.zoom))
  const edge = 0.5 / zoom
  const center = (v: number) => Math.max(edge, Math.min(1 - edge, v))
  return { time: key.time, x: center(key.x), y: center(key.y), zoom, ease: key.ease }
}

export function validCameraKey(k: CameraKey): boolean {
  return !!k && [k.time, k.x, k.y, k.zoom].every(Number.isFinite) &&
    k.time >= -1e8 && k.time <= 1e8 && k.x >= 0 && k.x <= 1 && k.y >= 0 && k.y <= 1 &&
    k.zoom >= 1 && k.zoom <= 5 && ['smooth', 'linear', 'cut'].includes(k.ease)
}

export function readCamera(data: unknown): CameraKey[] {
  if (!Array.isArray(data)) return []
  const byTime = new Map<number, CameraKey>()
  for (const k of data.slice(0, MAX_CAMERA_KEYS)) {
    if (validCameraKey(k)) byTime.set(k.time, normalizeCamera(k))
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time)
}

export function cameraAt(keys: CameraKey[], time: number): CameraKey {
  const i = keys.findIndex(k => k.time > time)
  if (i === 0 || !keys.length) return wide
  if (i < 0) return keys[keys.length - 1]
  const a = keys[i - 1]
  const b = keys[i]
  const u = (time - a.time) / (b.time - a.time)
  const p = b.ease === 'cut' ? 0 : b.ease === 'linear' ? u : u * u * (3 - 2 * u)
  const mix = (a: number, b: number) => a + p * (b - a)
  return { time, x: mix(a.x, b.x), y: mix(a.y, b.y), zoom: 1 / mix(1 / a.zoom, 1 / b.zoom), ease: b.ease }
}

// Preserve bracketing keys, including ones outside the trim. Clamping their
// times would restart an ease in the middle of a camera move.
export function cameraRange(keys: CameraKey[], start: number, end: number): CameraKey[] {
  const first = keys.findIndex(k => k.time >= start)
  if (first < 0) return keys.slice(-1)
  const after = keys.findIndex(k => k.time > end)
  return keys.slice(Math.max(0, first - 1), after < 0 ? keys.length : after + 1)
}
