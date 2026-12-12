export const SEASON_REEL_WIDTH = 1920
export const SEASON_REEL_HEIGHT = 1080
export const MAX_SEASON_REEL_CLIPS = 400

export interface SeasonReelClip {
  cardPng?: Uint8Array
  compare?: { videoPath: string; start: number; end: number }
  videoPath: string
  start: number
  end: number
  title: string
}

export interface SeasonReelRequest {
  productionId?: string
  target?: 'preview' | 'folder' | 'dialog'
  id: string
  title: string
  introPng: Uint8Array | null
  transitions: 'dip' | 'cut'
  clips: SeasonReelClip[]
}

export type SeasonReelResult =
  | { status: 'saved'; path: string; starts?: number[] }
  | { status: 'paused' }
  | { status: 'cancelled' }
  | { status: 'error'; error: string }

export interface SeasonReelProgress {
  id: string
  percent: number
  detail: string
}
