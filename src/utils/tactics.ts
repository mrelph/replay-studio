export type TacticsSide = 'actual' | 'recommended'
export type TacticsPoint = { x: number; y: number }
export type TacticsKeyframe = TacticsPoint & { time: number }
export type TacticsWindow = { start: number; end: number }
export type TacticsHighlight = TacticsWindow & { style: 'ring' | 'pulse' }
export type TacticsPlayer = { id: string; label: string; keys: TacticsKeyframe[]; highlight?: TacticsHighlight }
export type TacticsLane = { id: string; kind: 'arrow' | 'pass' | 'pressure'; from: TacticsPoint; to: TacticsPoint; timing?: TacticsWindow }
export type TacticsZone = { id: string; from: TacticsPoint; to: TacticsPoint; label: string; timing: TacticsWindow }
export type TacticsScene = { players: TacticsPlayer[]; lanes: TacticsLane[]; zones?: TacticsZone[] }
export type TacticsPlay = Record<TacticsSide, TacticsScene> & { name: string; duration: number; ghosts: boolean }
export type TacticsOutput = TacticsSide | 'comparison'

export const TACTICS_SIDES = ['actual', 'recommended'] as const
export const TACTICS_COLORS = { actual: '#ffba66', recommended: '#62ecd9' }
export const TACTICS_NAMES = { actual: 'Actual', recommended: 'Recommended' }
export const TACTICS_ZONE_FILL = 0.18
export const TACTICS_HIGHLIGHT_RADIUS = 6
export const MAX_TACTICS_PLAYERS = 12
export const MAX_TACTICS_LANES = 20
export const MAX_TACTICS_ZONES = 8
export const MAX_TACTICS_KEYS = 16
export const MIN_TACTICS_WINDOW = 0.02
const MIN_MARKER_POSITION = 0.04
const MAX_MARKER_POSITION = 1 - MIN_MARKER_POSITION

const formationPositions = {
  'Hockey · 2–1–2': [[0.28, 0.25], [0.72, 0.25], [0.5, 0.48], [0.3, 0.71], [0.7, 0.71]],
  'Hockey · 1–2–2': [[0.5, 0.22], [0.26, 0.43], [0.74, 0.43], [0.28, 0.72], [0.72, 0.72]],
  'Hockey · 1–3–1': [[0.5, 0.21], [0.2, 0.47], [0.5, 0.47], [0.8, 0.47], [0.5, 0.75]],
  Empty: [],
}
export const TACTICS_FORMATIONS = Object.keys(formationPositions) as (keyof typeof formationPositions)[]

export function tacticsFormation(name: keyof typeof formationPositions): TacticsScene {
  return {
    players: formationPositions[name].map(([x, y], index) => ({
      id: crypto.randomUUID(),
      label: String(index + 1),
      keys: [{ time: 0, x, y }],
    })),
    lanes: [],
  }
}

export function newTacticsPlay(): TacticsPlay {
  const actual = tacticsFormation('Hockey · 2–1–2')
  return { actual, recommended: actual, name: '', duration: 3, ghosts: true }
}

const unit = (value: number) => Math.max(0, Math.min(1, value))
export const tacticsTime = (value: number) => Math.round(unit(value) * 1000) / 1000

export function newTacticsWindow(at: number, length: number): TacticsWindow {
  const start = tacticsTime(Math.min(at, 1 - MIN_TACTICS_WINDOW))
  return { start, end: tacticsTime(start + length) }
}

export function tacticsLaneProgress(lane: TacticsLane, time: number): number {
  return lane.timing ? unit((time - lane.timing.start) / (lane.timing.end - lane.timing.start)) : 1
}

export function tacticsCueOpacity(timing: TacticsWindow, time: number): number {
  const edge = Math.min(0.06, (timing.end - timing.start) / 3)
  const enter = timing.start === 0 ? 1 : unit((time - timing.start) / edge)
  const exit = timing.end === 1 ? 1 : unit((timing.end - time) / edge)
  return Math.min(enter, exit)
}

export function tacticsHighlightVisual(highlight: TacticsHighlight, time: number) {
  const phase = unit((time - highlight.start) / (highlight.end - highlight.start))
  const pulse = highlight.style === 'pulse' ? Math.sin(2 * Math.PI * phase) ** 2 * (1 - phase * 0.45) : 0
  return { opacity: tacticsCueOpacity(highlight, time) * (0.78 + pulse * 0.22), scale: 1 + pulse * 0.5 }
}

export function tacticsPosition(player: TacticsPlayer, time: number): TacticsPoint {
  const endIndex = player.keys.findIndex(key => key.time >= time)
  if (endIndex === 0) return player.keys[0]
  if (endIndex === -1) return player.keys[player.keys.length - 1]
  const from = player.keys[endIndex - 1]
  const to = player.keys[endIndex]
  const t = (time - from.time) / (to.time - from.time)
  const progress = t * t * (3 - 2 * t)
  return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress }
}

export function upsertTacticsKey(player: TacticsPlayer, time: number, point: TacticsPoint): TacticsPlayer {
  const boundedTime = tacticsTime(time)
  const keys = player.keys.filter(key => key.time !== boundedTime)
  if (keys.length >= MAX_TACTICS_KEYS) return player
  const constrain = (value: number) => Math.max(MIN_MARKER_POSITION, Math.min(MAX_MARKER_POSITION, value))
  const next = { time: boundedTime, x: constrain(point.x), y: constrain(point.y) }
  return { ...player, keys: [...keys, next].sort((a, b) => a.time - b.time) }
}

type PointMap = (point: TacticsPoint) => TacticsPoint
const xy = ({ x, y }: TacticsPoint) => `${x} ${y}`

export function tacticsRoute(player: TacticsPlayer, place: PointMap): string {
  return player.keys.map((key, index) => `${index ? 'L' : 'M'} ${xy(place(key))}`).join(' ')
}

const between = (from: TacticsPoint, to: TacticsPoint, progress: number) => ({
  x: from.x + (to.x - from.x) * progress,
  y: from.y + (to.y - from.y) * progress,
})

export function tacticsLaneStyle(kind: TacticsLane['kind'], size: number) {
  return {
    width: size * (kind === 'pressure' ? 1.25 : 0.9),
    dash: kind === 'pass' ? [size * 3, size * 2] : kind === 'pressure' ? [size * 1.1, size * 1.7] : [],
  }
}

export function tacticsArrow(lane: TacticsLane, place: PointMap, unitSize: number, progress = 1) {
  const from = place(lane.from)
  const to = place(lane.to)
  const dx = to.x - from.x
  const dy = to.y - from.y
  const bend = lane.kind === 'pressure' ? -0.16 : lane.kind === 'arrow' ? 0.24 : 0
  const control = { x: (from.x + to.x) / 2 - dy * bend, y: (from.y + to.y) / 2 + dx * bend }
  const partialControl = between(from, control, progress)
  const tip = between(partialControl, between(control, to, progress), progress)
  const tangent = Math.atan2(tip.y - partialControl.y, tip.x - partialControl.x)
  const size = Math.min(unitSize * 3.5, Math.hypot(dx, dy) / 3, Math.hypot(tip.x - from.x, tip.y - from.y) * 0.8)
  const wing = (offset: number) => ({
    x: tip.x - size * Math.cos(tangent + offset),
    y: tip.y - size * Math.sin(tangent + offset),
  })
  const left = wing(0.45)
  const right = wing(-0.45)
  return {
    from, control: partialControl, tip, left, right,
    path: `M ${xy(from)} Q ${xy(partialControl)} ${xy(tip)}`,
    head: `M ${xy(tip)} L ${xy(left)} L ${xy(right)} Z`,
  }
}

export function tacticsZoneBounds(zone: TacticsZone, place: PointMap) {
  const from = place(zone.from)
  const to = place(zone.to)
  return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }
}

export function tacticsZoneLabelSize(label: string, width: number, height: number, size: number): number {
  return Math.min(size * 4.5, width / (label.length * 0.8 + 1.5), height * 0.52)
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}

function point(value: unknown): value is TacticsPoint {
  const data = record(value)
  return Boolean(data && [data.x, data.y].every(v => typeof v === 'number' && v >= 0 && v <= 1))
}

function windowTiming(value: unknown): value is TacticsWindow {
  const data = record(value)
  return Boolean(data && typeof data.start === 'number' && typeof data.end === 'number'
    && data.start >= 0 && data.end <= 1 && data.end - data.start >= MIN_TACTICS_WINDOW - 1e-8)
}

function scene(value: unknown): value is TacticsScene {
  const data = record(value)
  if (!data || !Array.isArray(data.players) || !Array.isArray(data.lanes)
    || data.players.length > MAX_TACTICS_PLAYERS || data.lanes.length > MAX_TACTICS_LANES) return false
  const playerIds = new Set<string>()
  for (const raw of data.players) {
    const player = record(raw)
    if (!player || typeof player.id !== 'string' || !player.id || playerIds.has(player.id)
      || typeof player.label !== 'string' || player.label.length > 4 || !Array.isArray(player.keys)
      || !player.keys.length || player.keys.length > MAX_TACTICS_KEYS) return false
    if (player.highlight !== undefined) {
      const highlight = record(player.highlight)
      if (!highlight || (highlight.style !== 'ring' && highlight.style !== 'pulse') || !windowTiming(highlight)) return false
    }
    let last = -1
    for (const key of player.keys) {
      const entry = record(key)
      if (!point(key) || !entry || typeof entry.time !== 'number' || !Number.isFinite(entry.time)
        || entry.time <= last || entry.time > 1 || (last === -1 && entry.time !== 0)) return false
      last = entry.time
    }
    playerIds.add(player.id)
  }
  const laneIds = new Set<string>()
  for (const raw of data.lanes) {
    const lane = record(raw)
    if (!lane || typeof lane.id !== 'string' || !lane.id || laneIds.has(lane.id)
      || (lane.kind !== 'arrow' && lane.kind !== 'pass' && lane.kind !== 'pressure') || !point(lane.from) || !point(lane.to)
      || (lane.timing !== undefined && !windowTiming(lane.timing))
      || Math.hypot(lane.to.x - lane.from.x, lane.to.y - lane.from.y) < 0.01) return false
    laneIds.add(lane.id)
  }
  if (data.zones !== undefined) {
    if (!Array.isArray(data.zones) || data.zones.length > MAX_TACTICS_ZONES) return false
    const zoneIds = new Set<string>()
    for (const raw of data.zones) {
      const zone = record(raw)
      if (!zone || typeof zone.id !== 'string' || !zone.id || zoneIds.has(zone.id)
        || typeof zone.label !== 'string' || zone.label.length > 18 || !windowTiming(zone.timing)
        || !point(zone.from) || !point(zone.to)
        || Math.min(Math.abs(zone.to.x - zone.from.x), Math.abs(zone.to.y - zone.from.y)) < 0.02) return false
      zoneIds.add(zone.id)
    }
  }
  return true
}

export function parseTacticsPlay(value: unknown): TacticsPlay | null {
  const data = record(value)
  if (!data || typeof data.name !== 'string' || data.name.length > 48
    || typeof data.duration !== 'number' || !Number.isFinite(data.duration) || data.duration < 1 || data.duration > 8
    || typeof data.ghosts !== 'boolean' || !scene(data.actual) || !scene(data.recommended)) return null
  return {
    name: data.name,
    duration: data.duration,
    ghosts: data.ghosts,
    actual: data.actual,
    recommended: data.recommended,
  }
}

export const TACTICS_STORAGE = 'replay-studio-tactical-plays'
export const MAX_TACTICS_TEMPLATES = 16
export type TacticsTemplate = { play: TacticsPlay; output?: TacticsOutput }

export function parseTacticsTemplate(item: unknown): TacticsTemplate | undefined {
  const entry = record(item)
  const play = parseTacticsPlay(entry?.play ?? item)
  if (!play?.name.trim()) return
  const output = entry?.output
  if (output === undefined) return { play }
  if (output === 'actual' || output === 'recommended' || output === 'comparison') return { play, output }
}

export function readTacticsTemplates(storage: Pick<Storage, 'getItem'> = localStorage): TacticsTemplate[] {
  try {
    const data: unknown = JSON.parse(storage.getItem(TACTICS_STORAGE) ?? '[]')
    if (Array.isArray(data)) return data.flatMap(item => parseTacticsTemplate(item) ?? []).slice(0, MAX_TACTICS_TEMPLATES)
  } catch { /* Unavailable storage or malformed JSON. */ }
  return []
}

export function saveTacticsTemplates(templates: TacticsTemplate[]): void {
  localStorage.setItem(TACTICS_STORAGE, JSON.stringify(templates))
}
