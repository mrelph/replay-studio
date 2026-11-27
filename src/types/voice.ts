export interface VoiceClip {
  id: string
  startTime: number
  duration: number
  frozen: boolean
  mime: string
  take?: { id: string; offset: number; hold?: number }
}

export type VoiceDuck = 'low' | 'off' | 'full'
