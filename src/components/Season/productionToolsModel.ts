import { readTacticsTemplates } from '@/utils/tactics'
import { developmentClips, type DevelopmentScope } from '@/components/Development/developmentModel'
import type { DevelopmentJournal } from '@/components/Development/developmentStore'
import type { SeasonGame } from '@/types/season'
import type { RosterPlayer } from '@/utils/rosterImport'

export interface SavedSeasonReel {
  name: string
  keys: string[]
}

export const SEASON_REELS_STORAGE = 'replay-season-reels-v1'

export function readSeasonReels(value: unknown): SavedSeasonReel[] {
  if (!Array.isArray(value)) return []
  const names = new Set<string>()
  const reels: SavedSeasonReel[] = []
  for (const entry of value as unknown[]) {
    if (!entry || typeof entry !== 'object') continue
    const { name: title, keys: rawKeys } = entry as Partial<Record<keyof SavedSeasonReel, unknown>>
    if (typeof title !== 'string' || !Array.isArray(rawKeys)) continue
    const name = title.trim()
    const key = name.toLowerCase()
    if (!name || names.has(key)) continue
    const keys = [...new Set<string>(rawKeys.filter((value: unknown): value is string => typeof value === 'string' && !!value))]
    if (!keys.length) continue
    names.add(key)
    reels.push({ name, keys })
  }
  return reels
}

export function packageClips(scope: DevelopmentScope, player: RosterPlayer) {
  const playerTag = player.tag.toLowerCase()
  const excluded = new Map(scope.games.map((game) => [game.id, new Set(game.feedback.find((entry) => (
    entry.teamProfileId === game.teamId && entry.playerTag.toLowerCase() === playerTag
  ))?.excludedClipIds)]))
  return developmentClips(scope, player).filter(({ game, clip }) => !excluded.get(game.id)?.has(clip.id))
}

export function readLocalData(storage: Pick<Storage, 'getItem'>, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

export function seasonBackup(games: SeasonGame[], reels: SavedSeasonReel[], journals: Record<string, DevelopmentJournal>, storage: Pick<Storage, 'getItem'>, projectIds = games.map(({ id }) => id)) {
  const settings = readLocalData(storage, 'replay-season-library-v1') as { details?: unknown, collections?: unknown, reel?: unknown } | null
  return {
    schema: 'replay-studio-season-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    games: games.map((game) => ({ ...game, videoUrl: undefined })),
    projectIds,
    settings: settings && { details: settings.details ?? {}, collections: settings.collections ?? [], reel: settings.reel ?? [] },
    teamProfiles: readLocalData(storage, 'replay-studio-team-profiles'),
    reels,
    sequences: readTacticsTemplates(storage),
    presentations: readLocalData(storage, 'replay-presentations-v1') ?? [],
    presentationDraft: readLocalData(storage, 'replay-presentation-draft-v1'),
    developmentJournal: journals,
  }
}
