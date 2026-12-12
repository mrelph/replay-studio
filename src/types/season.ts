import type { Clip } from './clip'
import type { RosterPlayer } from '@/utils/rosterImport'
import type { PlayerFeedback } from '@/stores/feedbackStore'

export interface SeasonGame {
  id: string
  projectPath: string
  name: string
  teamId: string
  graphics?: import('@/stores/graphicsStore').GraphicsKit
  teamName: string
  season: string
  opponent: string
  date: string
  score: string
  videoPath: string
  videoUrl: string
  sourceDuration?: number
  roster: RosterPlayer[]
  clips: Clip[]
  feedback: PlayerFeedback[]
}

export interface SeasonPick {
  game: SeasonGame
  clip: Clip
}
