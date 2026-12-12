export interface VoiceClip {
  id: string
  startTime: number
  duration: number
  frozen: boolean
  mime: string
  take?: { id: string; offset: number; hold?: number; holdOffset?: number; recordingId?: string }
}

export type VoiceDuck = 'low' | 'off' | 'full'

export interface AudioMixLevels {
  game: number
  narration: number
}
