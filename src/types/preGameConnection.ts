import type { PreGameSnapshot } from './preGame'

export interface PreGameTeam {
  id: string
  name: string
}

export type PreGameConnectionState =
  | { status: 'signed-out'; teams: []; selectedTeamId: null }
  | { status: 'needs-team'; teams: PreGameTeam[]; selectedTeamId: null }
  | { status: 'ready'; teams: PreGameTeam[]; selectedTeamId: string }

export interface PreGameGameSummary {
  id: string
  name: string | null
  opponent: string | null
  gameDate: string | null
  status: 'scheduled' | 'prepping' | 'live' | 'final' | 'cancelled'
  archived: boolean
}

export interface PreGameGamesPage {
  teamId: string
  games: PreGameGameSummary[]
  page: number
  hasMore: boolean
}

/** Only account choices and read-only game data cross the bridge after authentication. */
export interface PreGameConnectionApi {
  getState(): Promise<PreGameConnectionState>
  signIn(email: string, password: string): Promise<PreGameConnectionState>
  selectTeam(teamId: string): Promise<PreGameConnectionState>
  signOut(): Promise<PreGameConnectionState>
  listGames(page: number): Promise<PreGameGamesPage>
  getGame(gameId: string): Promise<PreGameSnapshot>
}
