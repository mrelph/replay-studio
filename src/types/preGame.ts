// Versioned read-only handoff shared by the file importer and the desktop API.
export interface PreGameAnchor {
  period: number
  clockRemainingMs: number
  mediaTimeMs: number
}

export interface PreGamePlay {
  id: string
  kind: 'event' | 'moment' | 'shift' | 'penalty'
  label: string
  note: string
  playerIds: string[]
  period: number | null
  clockRemainingMs: number | null
  endClockRemainingMs?: number | null
  mediaId?: string | null
  mediaTimeMs?: number | null
  endMediaTimeMs?: number | null
}

export interface PreGameSnapshot {
  version: 1
  gameDayOnly?: boolean
  gameId: string
  teamId: string
  teamName: string
  opponent: string
  date: string
  season: string
  score: string
  roster: { id: string; number: string; name: string; position: string }[]
  lines: { id: string; kind: 'forwardLines' | 'defensivePairs'; players: (string | null)[] }[]
  plays: PreGamePlay[]
  media: { id: string; name: string; anchors: PreGameAnchor[] }[]
}

export interface PreGameLink {
  game: PreGameSnapshot
  mediaId: string | null
  anchors: PreGameAnchor[]
  before: number
  after: number
}
