import type { PreGamePlay, PreGameSnapshot } from '../src/types/preGame'
import { parsePreGameSnapshot } from '../src/utils/preGameSnapshot'

type Row = Record<string, unknown>
function invalid(): never { throw new Error('Unexpected PreGame Game Day response. Refresh the game and try again.') }
function row(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : invalid()
}
function rows(value: unknown) { return Array.isArray(value) ? value.map(row) : invalid() }
function text(value: unknown) { return typeof value === 'string' ? value : invalid() }
function nullableTime(value: unknown) { return value === null || typeof value === 'number' ? value : invalid() }

function gameDayPlays(events: Row[]) {
  // As in PreGame computeEffectiveEventIds, a correction's explicit void
  // cancels the old fact, even when it arrives on a subsequent page.
  const voided = new Set(events.filter(e => e.kind === 'void').map(e => text(e.voidsEventId)))
  const plays: PreGamePlay[] = []
  const open = new Map<string, PreGamePlay>()
  for (const e of events) {
    if (e.kind === 'void' || voided.has(text(e.id))) continue
    if (e.kind !== 'fact') invalid()
    const type = text(e.eventType)
    if (['roster_adjustment', 'player_status_change', 'period_change', 'strength_override'].includes(type)) continue
    const players = rows(e.participants).map(p => text(p.playerId))
    const period = nullableTime(e.period)
    const payload = row(e.payload)
    const clockRemainingMs = payload.durationUnknown ? null : nullableTime(e.clockRemainingMs)
    if (type === 'shift_end') {
      const start = open.get(players[0])
      if (start && start.period === period) start.endClockRemainingMs = clockRemainingMs
      open.delete(players[0])
      continue
    }
    const shift = type === 'shift_start'
    if (shift && !players.length) invalid()
    const name = type.replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase())
    const side = payload.team === 'for' || payload.team === 'against' ? ' ' + payload.team : ''
    const label = typeof payload.label === 'string' && payload.label.trim() ? payload.label : name + side
    const play: PreGamePlay = {
      id: text(e.id), kind: shift ? 'shift' : type === 'penalty' ? 'penalty' : 'event',
      label: shift ? 'Shift' : label, note: typeof payload.note === 'string' ? payload.note : '',
      playerIds: players, period, clockRemainingMs,
    }
    if (shift) open.set(players[0], play)
    plays.push(play)
  }
  return plays
}

// Older servers expose the game ledger, but no review video references or
// standalone Review Studio moments. Do not silently claim a full import.
export async function loadGameDaySnapshot(
  team: { id: string; name: string }, gameId: string, get: (path: string) => Promise<unknown>,
): Promise<PreGameSnapshot> {
  const base = '/api/mcp/v1/games/' + encodeURIComponent(gameId)
  const game = row(await get(base))
  if (game.id !== gameId || game.teamId !== team.id) invalid()
  const [roster, lines] = (await Promise.all([get(base + '/roster'), get(base + '/lines')])).map(row)
  if (roster.gameId !== gameId || lines.gameId !== gameId) invalid()
  const events: Row[] = []
  let cursor = '0'
  let epoch: number | undefined
  for (;;) {
    const page = row(await get(base + '/events?limit=500&after=' + cursor))
    if (typeof page.hasMore !== 'boolean' || typeof page.restartEpoch !== 'number') invalid()
    if (epoch !== undefined && epoch !== page.restartEpoch) throw new Error('Game restarted during import. Refresh to load the new game.')
    epoch = page.restartEpoch
    const batch = rows(page.events)
    if (batch.length > 500 || events.length + batch.length > 40000) invalid()
    for (const event of batch) {
      const seq = text(event.serverSeq)
      if (event.gameId !== gameId || !/^\d{1,19}$/.test(seq) || BigInt(seq) <= BigInt(cursor)) invalid()
      cursor = seq
      events.push(event)
    }
    if (page.nextCursor !== cursor || (!batch.length && page.hasMore)) invalid()
    if (!page.hasMore) break
  }
  let score = ''
  if (game.status === 'final' || game.status === 'live') {
    const report = row(await get(base + '/box-score'))
    if (report.state !== 'empty') {
      const goals = row(row(report.header).score)
      if (!Number.isInteger(goals.for) || !Number.isInteger(goals.against)) invalid()
      score = String(goals.for) + '–' + String(goals.against)
    }
  }
  return parsePreGameSnapshot({
    version: 1, gameDayOnly: true, teamId: team.id, teamName: team.name, gameId,
    date: game.gameDate ?? '', opponent: game.opponent ?? '', score, season: '',
    roster: rows(roster.rows).filter(p => p.status !== 'unavailable').map(p => ({
      id: p.playerId, number: p.jerseyNumber == null ? '' : String(p.jerseyNumber), name: p.name, position: p.position ?? '',
    })),
    lines: rows(lines.units).flatMap(unit => {
      const forward = unit.unitType === 'forward_line'
      if (!forward && unit.unitType !== 'defense_pair') return []
      const slots = rows(unit.slots)
      const players = (forward ? ['LW', 'C', 'RW'] : ['LD', 'RD']).map(s => slots.find(p => p.slot === s)?.playerId ?? null)
      return [{ id: unit.id, kind: forward ? 'forwardLines' : 'defensivePairs', players }]
    }),
    media: [], plays: gameDayPlays(events),
  })
}
