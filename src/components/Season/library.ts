import { importProjectFromJSON } from '@/utils/projectSerializer'
import { filterClips } from '@/utils/clipLibrary'
import { playerLabel } from '@/utils/rosterImport'
import type { SeasonGame, SeasonPick } from '@/types/season'
import type { ClipFilter } from '@/stores/smartCollectionStore'

export type GameDetails = Pick<SeasonGame, 'date' | 'opponent' | 'score' | 'season'>
export interface SeasonFilter extends ClipFilter {
  season: string
  team: string
  gameId: string
}

export const emptyFilter: SeasonFilter = { season: '', team: '', gameId: '', query: '', match: 'all', tags: [] }
export const pickKey = ({ game, clip }: SeasonPick) => JSON.stringify([game.id, clip.id])

export function gameFromFile(id: string, data: {json: string, source: string, projectPath?: string}, overrides?: Partial<GameDetails>): SeasonGame {
  const project = importProjectFromJSON(data.json)
  const projectPath = data.projectPath ?? id
  const team = project.teamProfile
  const game = team && team.id === 'pregame-' + project.preGame?.game.teamId ? project.preGame?.game : undefined
  const date = game?.date || (typeof project.createdAt === 'string' ? project.createdAt.slice(0, 10) : '')
  return {
    id, projectPath, videoPath: data.source, sourceDuration: project.sourceDuration,
    videoUrl: data.source ? 'local-video://video/' + encodeURIComponent(data.source) : '',
    name: typeof project.name === 'string' && project.name || projectPath.split(/[\\/]/).pop() || 'Game',
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '', season: team?.season ?? '',
    teamId: team?.id ?? '', teamName: team?.name ?? '', opponent: team?.opponent ?? '', score: game?.score ?? '',
    graphics: team?.graphics ?? project.graphics,
    roster: team?.roster ?? [], clips: project.clips ?? [],
    feedback: (project.playerFeedback ?? []).filter(f => (f.teamProfileId ?? '') === (team?.id ?? '')),
    ...overrides,
  }
}

export function findPlays(games: SeasonGame[], filter: SeasonFilter): SeasonPick[] {
  return games.flatMap(game => {
    if ((filter.gameId && game.id !== filter.gameId) ||
        (filter.season && game.season !== filter.season) ||
        (filter.team && game.teamId !== filter.team)) return []
    const labels = new Map(game.roster.map(player => [player.tag.toLowerCase(), playerLabel(player)]))
    const info = [game.name, game.teamName, game.opponent, game.date, game.season].join(' ').toLowerCase()
    const query = filter.query.split(/\s+/).filter(word => !info.includes(word.toLowerCase())).join(' ')
    return filterClips(game.clips, { ...filter, query }, labels).map(clip => ({game, clip}))
  })
}

export function restorePicks(games: SeasonGame[], keys: string[]) {
  const byKey = new Map(findPlays(games, emptyFilter).map(pick => [pickKey(pick), pick]))
  return keys.flatMap(key => byKey.get(key) ?? [])
}
