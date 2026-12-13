import type { PreGameAnchor, PreGameLink, PreGamePlay, PreGameSnapshot } from '../types/preGame'

function invalid(): never { throw new Error('Invalid PreGame game data. Export the game again from PreGame.') }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid()
}
function array(value: unknown, max: number): unknown[] {
  return Array.isArray(value) && value.length <= max ? value : invalid()
}
function string(value: unknown, max = 256): string {
  return typeof value === 'string' && value.length <= max ? value.trim() : invalid()
}
function id(value: unknown): string {
  const key = string(value, 180)
  return /^[a-zA-Z0-9_.:-]+$/.test(key) ? key : invalid()
}
function unique<T>(items: T[], key: (item: T) => string): T[] {
  return new Set(items.map(key)).size === items.length ? items : invalid()
}
function time(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 86400000 ? value : invalid()
}
function period(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && (value <= 9 || value === 99) ? value : invalid()
}
function points(value: unknown): PreGameAnchor[] {
  return array(value, 1000).map(item => {
    const point = record(item)
    return { period: period(point.period), clockRemainingMs: time(point.clockRemainingMs), mediaTimeMs: time(point.mediaTimeMs) }
  })
}

function play(value: unknown): PreGamePlay {
  const row = record(value)
  const kind = row.kind
  if (kind !== 'moment' && kind !== 'event' && kind !== 'shift' && kind !== 'penalty') invalid()
  return {
    id: id(row.id), kind, label: string(row.label, 512) || invalid(), note: string(row.note, 10000),
    playerIds: Array.from(new Set(array(row.playerIds, 250).map(id))),
    period: row.period == null ? null : period(row.period),
    clockRemainingMs: row.clockRemainingMs == null ? null : time(row.clockRemainingMs),
    endClockRemainingMs: row.endClockRemainingMs == null ? null : time(row.endClockRemainingMs),
    mediaId: row.mediaId == null ? null : id(row.mediaId),
    mediaTimeMs: row.mediaTimeMs == null ? null : time(row.mediaTimeMs),
    endMediaTimeMs: row.endMediaTimeMs == null ? null : time(row.endMediaTimeMs),
  }
}

// Rebuild the allowlisted shape so session credentials, URLs and unrelated
// metadata cannot hitch a ride into a project or renderer from a response.
export function parsePreGameSnapshot(value: unknown): PreGameSnapshot {
  const data = record(value)
  if (data.version !== 1) throw new Error('Choose a Replay Studio game export from PreGame (version 1).')
  const roster = unique(array(data.roster, 250).map(item => {
    const player = record(item)
    const number = string(player.number, 4).replace(/^#/, '')
    if (!/^\d{0,3}$/.test(number)) invalid()
    return { id: id(player.id), number, name: string(player.name, 120) || invalid(), position: string(player.position, 32) }
  }), p => p.id)
  const lines = array(data.lines, 24).map((item): PreGameSnapshot['lines'][number] => {
    const line = record(item)
    const kind = line.kind
    if (kind !== 'forwardLines' && kind !== 'defensivePairs') invalid()
    const players = array(line.players, 3).map(player => player === null ? null : id(player))
    if (players.length !== (kind === 'forwardLines' ? 3 : 2)) invalid()
    return { id: id(line.id), kind, players }
  })
  return {
    version: 1, ...(data.gameDayOnly === true ? { gameDayOnly: true } : {}),
    gameId: id(data.gameId), teamId: id(string(data.teamId, 90)),
    teamName: string(data.teamName) || invalid(), date: string(data.date, 80), opponent: string(data.opponent),
    season: string(data.season), score: string(data.score, 80),
    roster, lines: unique(lines, l => l.id),
    plays: unique(array(data.plays, 20000).map(play), p => p.kind + ':' + p.id),
    media: unique(array(data.media, 200).map(item => {
      const video = record(item)
      return { id: id(video.id), name: string(video.name, 512), anchors: points(video.anchors) }
    }), m => m.id),
  }
}

export function readPreGameLink(value: unknown): PreGameLink | undefined {
  try {
    const data = record(value)
    const game = parsePreGameSnapshot(data.game)
    const mediaId = data.mediaId === null ? null : id(data.mediaId)
    if (mediaId !== null && !game.media.some(m => m.id === mediaId)) return
    return { game, mediaId, anchors: points(data.anchors), before: Math.min(60, time(data.before)), after: Math.min(60, time(data.after)) }
  } catch { return }
}
