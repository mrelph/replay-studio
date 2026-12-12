import { MAX_TACTICS_TEMPLATES, TACTICS_STORAGE, parseTacticsTemplate, readTacticsTemplates, type TacticsTemplate } from '@/utils/tactics'
import { DEVELOPMENT_STORAGE, OBJECTIVE_STATUSES, type DevelopmentJournal } from '@/components/Development/developmentStore'
import { DRAFT_KEY, SAVED_KEY, readStoryboard, type Storyboard } from '@/components/Presentation/storyboard'
import { parsePlayerFeedback } from '@/stores/feedbackStore'
import { readKit } from '@/stores/graphicsStore'
import { MAX_PROFILES, TEAM_PROFILES_STORAGE, readTeamProfile, type TeamProfile } from '@/stores/teamProfileStore'
import type { SeasonGame } from '@/types/season'
import { sanitizeClips } from '@/utils/projectSerializer'
import { readRoster } from '@/utils/rosterImport'
import type { GameDetails, SeasonFilter } from './library'
import { readLocalData, readSeasonReels, SEASON_REELS_STORAGE, type SavedSeasonReel } from './productionToolsModel'

export const SEASON_SETTINGS_STORAGE = 'replay-season-library-v1'

export interface SeasonSettings {
  details: Record<string, Partial<GameDetails>>
  collections: { name: string; filter: SeasonFilter }[]
  reel: string[]
  offlineIds?: string[]
  snapshots?: Record<string, SeasonGame>
}

interface Backup {
  exportedAt: string
  projectIds: string[]
  snapshots: SeasonGame[]
  settings: SeasonSettings
  reels: SavedSeasonReel[]
  sequences: TacticsTemplate[]
  presentations: Storyboard[]
  presentationDraft: Storyboard | null
  teamProfiles: TeamProfile[]
  journals: Record<string, DevelopmentJournal>
}

const detailsFields = ['date', 'opponent', 'score', 'season'] as const
const isText = (value: unknown): value is string => typeof value === 'string'
const projectId = (value: unknown): value is string => isText(value) && value.length <= 4096 && !value.includes('\0') && /^(\/|\\\\|[a-z]:[\\/])/i.test(value)

function invalid(section: string): never {
  throw new Error(`The backup contains invalid ${section}.`)
}

function record(value: unknown, section: string): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return invalid(section)
}

function list(value: unknown, section: string): unknown[] {
  if (Array.isArray(value)) return value
  return invalid(section)
}

function pair(value: string): [string, string] | undefined {
  try {
    const result: unknown = JSON.parse(value)
    if (Array.isArray(result) && result.length === 2 && result.every(isText)) return [result[0], result[1]]
  } catch { /* A reference must be a serialized pair. */ }
}

function playKey(key: unknown): key is string {
  const fields = isText(key) ? pair(key) : undefined
  return !!fields && projectId(fields[0]) && !!fields[1]
}

function readKeys(value: unknown, section: string) {
  const keys = list(value, section)
  if (!keys.every(playKey)) return invalid(section)
  return [...new Set(keys)]
}

function readSettings(value: unknown): SeasonSettings {
  if (value === null) return { details: {}, collections: [], reel: [] }
  const data = record(value, 'season settings')
  const details = Object.fromEntries(Object.entries(record(data.details, 'game details')).map(([id, value]) => {
    if (!projectId(id)) return invalid('game details')
    const fields = record(value, 'game details')
    return [id, Object.fromEntries(detailsFields.flatMap((field) => {
      const text = fields[field]
      if (text === undefined) return []
      if (!isText(text)) return invalid('game details')
      return [[field, text]]
    }))]
  }))
  const collections = list(data.collections, 'play collections').map((value): SeasonSettings['collections'][number] => {
    const { name, filter } = record(value, 'play collections')
    const { season, team, gameId, query, match, tags } = record(filter, 'a collection filter')
    if (!isText(name) || !name.trim() || !isText(season) || !isText(team) || !isText(gameId) ||
        (gameId !== '' && !projectId(gameId)) || !isText(query) || (match !== 'all' && match !== 'any') ||
        !Array.isArray(tags) || !tags.every(isText)) return invalid('play collections')
    return { name, filter: { season, team, gameId, query, match, tags } }
  })
  return { details, collections, reel: readKeys(data.reel, 'current reel') }
}

function readSnapshot(value: unknown): SeasonGame {
  const game = record(value, 'game information')
  const { id, name, teamName, teamId, date, opponent, score, season } = game
  if (!projectId(id) || !isText(name) || !isText(teamName) || !isText(teamId) || !isText(date) ||
      !isText(opponent) || !isText(score) || !isText(season)) return invalid('game information')
  const clips = list(game.clips, 'game clips')
  const sanitized = sanitizeClips(clips)
  if (sanitized.length !== clips.length || clips.some((clip) => !isText(record(clip, 'game clips').id))) return invalid('game clips')
  return {
    id, name, teamName, teamId, date, opponent, score, season,
    projectPath: id, videoPath: '', videoUrl: '', clips: sanitized,
    roster: readRoster(list(game.roster, 'game roster')), feedback: parsePlayerFeedback(list(game.feedback, 'game feedback')),
    graphics: readKit(game.graphics),
  }
}

function readStory(value: unknown, saved: boolean): Storyboard {
  const draft = readStoryboard(value)
  if (!draft || draft.items.length !== list(record(value, 'presentations').items, 'presentation slides').length ||
      (saved && !draft.name.trim()) || draft.items.some((item) => (
        item.kind === 'play' ? item.source !== '' && !playKey(item.source) : item.kind === 'comparison' &&
        [item.left, item.right].some((key) => key !== '' && !playKey(key))
      ))) return invalid('presentations')
  return draft
}

function readJournals(value: unknown) {
  return Object.fromEntries(Object.entries(record(value, 'player journals')).map(([key, value]) => {
    if (!pair(key)?.every(Boolean)) return invalid('player journal keys')
    const journal = record(value, 'player journals')
    const notes = list(journal.notes, 'player notes').map((value) => {
      const { id, date, game, comments } = record(value, 'player notes')
      if (!isText(id) || !id || !isText(date) || !isText(game) || !isText(comments)) return invalid('player notes')
      return { id, date, game, comments }
    })
    const objectives = list(journal.objectives, 'player objectives').map((value) => {
      const { id, title, updates } = record(value, 'player objectives')
      if (!isText(id) || !id || !isText(title)) return invalid('player objectives')
      return { id, title, updates: list(updates, 'objective updates').map((value) => {
        const { date, status, note } = record(value, 'objective updates')
        const validStatus = OBJECTIVE_STATUSES.find((value) => value === status)
        if (!isText(date) || !validStatus || !isText(note)) return invalid('objective updates')
        return { date, status: validStatus, note }
      }) }
    })
    return [key, { notes, objectives }]
  }))
}

export function parseSeasonBackup(text: string): Backup {
  let decoded: unknown
  try { decoded = JSON.parse(text) } catch { throw new Error('Choose a valid season backup JSON file.') }
  const data = record(decoded, 'season backup')
  if (data.schema !== 'replay-studio-season-backup' || data.version !== 1) throw new Error('This season backup format is unsupported.')
  if (!isText(data.exportedAt) || !Number.isFinite(Date.parse(data.exportedAt))) return invalid('export date')
  const snapshots = list(data.games, 'games').map(readSnapshot)
  const settings = readSettings(data.settings)
  const reels = list(data.reels, 'saved reels').map((value) => {
    const { name, keys } = record(value, 'saved reels')
    const parsed = readKeys(keys, 'saved reels')
    if (!isText(name) || !name.trim() || !parsed.length) return invalid('saved reels')
    return { name, keys: parsed }
  })
  const sequences = data.sequences === undefined ? [] : list(data.sequences, 'tactical sequences')
    .map(value => parseTacticsTemplate(value) ?? invalid('tactical sequences'))
  const presentations = list(data.presentations, 'presentations').map((value) => readStory(value, true))
  const presentationDraft = data.presentationDraft === null ? null : readStory(data.presentationDraft, false)
  const teamProfiles = data.teamProfiles === null ? [] : list(data.teamProfiles, 'team profiles').map((value) => readTeamProfile(value) ?? invalid('team profiles'))
  const journals = readJournals(data.developmentJournal)
  const ids = data.projectIds === undefined ? [] : list(data.projectIds, 'project references')
  if (!ids.every(projectId)) return invalid('project references')
  const legacyKeys = data.projectIds === undefined ? [...settings.reel, ...reels.flatMap(({ keys }) => keys),
    ...[...presentations, ...(presentationDraft ? [presentationDraft] : [])].flatMap(({ items }) => items.flatMap((item) =>
      item.kind === 'play' ? [item.source] : item.kind === 'comparison' ? [item.left, item.right] : []))] : []
  const projectIds = [...new Set([...ids, ...snapshots.map(({ id }) => id), ...legacyKeys.flatMap((key) => pair(key)?.[0] ?? [])])]
  return { exportedAt: data.exportedAt, projectIds, snapshots, settings, reels, sequences, presentations, presentationDraft, teamProfiles, journals }
}

export function planSeasonRestore(backup: Backup, current: {
  settings: SeasonSettings
  projectIds: string[]
  savedProfiles: TeamProfile[]
  journals: Record<string, DevelopmentJournal>
  storage: Pick<Storage, 'getItem'>
}) {
  let conflicts = 0
  function differs<T>(existing: T, incoming: T) {
    if (JSON.stringify(existing) !== JSON.stringify(incoming)) conflicts++
  }
  function merge<T>(local: T[], incoming: T[], key: (entry: T) => string, limit = Infinity) {
    const result = new Map(local.map((entry) => [key(entry), entry]))
    for (const entry of incoming) {
      const id = key(entry)
      const existing = result.get(id)
      if (existing !== undefined) differs(existing, entry)
      else if (result.size < limit) result.set(id, entry)
      else conflicts++
    }
    return [...result.values()]
  }
  const existing = current.settings
  const known = new Set(current.projectIds)
  const reconnect = backup.projectIds.filter((id) => !known.has(id))
  const details = { ...existing.details }
  for (const [id, fields] of Object.entries(backup.settings.details)) {
    const local = details[id] ?? {}
    const shared = detailsFields.filter((field) => fields[field] !== undefined && local[field] !== undefined)
    if (shared.some((field) => fields[field] !== local[field])) conflicts++
    details[id] = { ...fields, ...local }
  }
  const settings: SeasonSettings = {
    details,
    collections: merge(existing.collections, backup.settings.collections, ({ name }) => name),
    reel: [...new Set([...existing.reel, ...backup.settings.reel])],
    offlineIds: [...new Set([...(existing.offlineIds ?? []), ...reconnect])],
    snapshots: { ...Object.fromEntries(backup.snapshots.filter(({ id }) => !known.has(id)).map((game) => [game.id, game])), ...existing.snapshots },
  }
  const reels = merge(readSeasonReels(readLocalData(current.storage, SEASON_REELS_STORAGE)), backup.reels, ({ name }) => name.toLowerCase())
  const saved = readLocalData(current.storage, SAVED_KEY)
  const presentations = merge(Array.isArray(saved) ? saved.flatMap((value) => readStoryboard(value) ?? []) : [], backup.presentations, ({ id }) => id)
  const draft = readStoryboard(readLocalData(current.storage, DRAFT_KEY))
  if (draft && backup.presentationDraft) differs(draft, backup.presentationDraft)
  const presentationDraft = draft ?? backup.presentationDraft
  const savedProfiles = merge(current.savedProfiles, backup.teamProfiles, ({ id }) => id, MAX_PROFILES)
  const journals = { ...current.journals }
  for (const [key, journal] of Object.entries(backup.journals)) {
    const local = journals[key]
    if (!local) { journals[key] = journal; continue }
    const objectives = new Map(local.objectives.map((objective) => [objective.id, objective]))
    for (const incoming of journal.objectives) {
      const existing = objectives.get(incoming.id)
      if (!existing) { objectives.set(incoming.id, incoming); continue }
      differs(existing.title, incoming.title)
      const updates = merge(existing.updates, incoming.updates, ({ date, status, note }) => JSON.stringify([date, status, note]))
      objectives.set(incoming.id, { ...existing, updates: updates.sort((a, b) => a.date.localeCompare(b.date)) })
    }
    journals[key] = {
      objectives: [...objectives.values()],
      notes: merge(local.notes, journal.notes, ({ id }) => id).sort((a, b) => b.date.localeCompare(a.date)),
    }
  }
  const changes = new Map<string, unknown>([
    [SEASON_SETTINGS_STORAGE, settings], [SEASON_REELS_STORAGE, reels], [SAVED_KEY, presentations],
    [TEAM_PROFILES_STORAGE, savedProfiles], [DEVELOPMENT_STORAGE, journals],
  ])
  if (backup.sequences.length) {
    const sequences = merge(readTacticsTemplates(current.storage), backup.sequences, ({ play }) => play.name, MAX_TACTICS_TEMPLATES)
    changes.set(TACTICS_STORAGE, sequences)
  }
  if (presentationDraft) changes.set(DRAFT_KEY, presentationDraft)
  return { changes, settings, reels, savedProfiles, journals, reconnect, conflicts }
}

export function writeSeasonRestore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, changes: Map<string, unknown>) {
  const prepared = [...changes].map(([key, data]) => ({ key, next: JSON.stringify(data), previous: storage.getItem(key) }))
  const written: typeof prepared = []
  try {
    for (const entry of prepared) {
      if (entry.previous === entry.next) continue
      storage.setItem(entry.key, entry.next)
      written.push(entry)
    }
  } catch {
    for (const { key, previous } of written.reverse()) {
      if (previous === null) storage.removeItem(key)
      else storage.setItem(key, previous)
    }
    throw new Error('Could not restore the backup. Check available storage and try again.')
  }
}
