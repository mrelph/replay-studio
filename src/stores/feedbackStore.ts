import { create } from 'zustand'
import { clampCardSeconds, DEFAULT_CARD_SECONDS } from '@/export/reelPlan'
import { clampNotes, normalizeTag } from '@/utils/clipTags'

export interface PlayerFeedback {
  playerTag: string
  teamProfileId?: string
  clipOrder: string[]
  excludedClipIds: string[]
  introCard: boolean
  introSeconds: number
  comments: string
  objectives: string
}

export function defaultPlayerFeedback(playerTag: string, teamProfileId?: string): PlayerFeedback {
  return {
    playerTag,
    ...(teamProfileId ? { teamProfileId } : {}),
    clipOrder: [],
    excludedClipIds: [],
    introCard: true,
    introSeconds: DEFAULT_CARD_SECONDS,
    comments: '',
    objectives: '',
  }
}

function feedbackKey(playerTag: string, teamProfileId?: string) {
  return JSON.stringify([teamProfileId ?? '', playerTag.toLowerCase()])
}

function clipIds(value: unknown) {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && !!id.trim()))] : []
}

export function parsePlayerFeedback(data: unknown): PlayerFeedback[] {
  if (!Array.isArray(data)) return []
  const byPlayer = new Map<string, PlayerFeedback>()
  for (const entry of data) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const raw = entry as Record<string, unknown>
    const playerTag = typeof raw.playerTag === 'string' ? normalizeTag(raw.playerTag) : ''
    const teamProfileId = raw.teamProfileId
    if (teamProfileId !== undefined && (typeof teamProfileId !== 'string' || !teamProfileId.trim() || teamProfileId.length > 100)) continue
    const key = feedbackKey(playerTag, teamProfileId)
    if (!playerTag || byPlayer.has(key)) continue
    byPlayer.set(key, {
      playerTag,
      ...(teamProfileId ? { teamProfileId } : {}),
      clipOrder: clipIds(raw.clipOrder),
      excludedClipIds: clipIds(raw.excludedClipIds),
      introCard: raw.introCard !== false,
      introSeconds: clampCardSeconds(typeof raw.introSeconds === 'number' ? raw.introSeconds : DEFAULT_CARD_SECONDS),
      comments: typeof raw.comments === 'string' ? clampNotes(raw.comments) : '',
      objectives: typeof raw.objectives === 'string' ? clampNotes(raw.objectives) : '',
    })
  }
  return Array.from(byPlayer.values())
}

interface FeedbackState {
  feedback: PlayerFeedback[]
  load: (data: unknown) => void
  update: (playerTag: string, patch: Partial<Omit<PlayerFeedback, 'playerTag' | 'teamProfileId'>>, teamProfileId?: string) => void
}

export const useFeedbackStore = create<FeedbackState>((set) => ({
  feedback: [],
  load: (data) => set({ feedback: parsePlayerFeedback(data) }),
  update: (playerTag, patch, teamProfileId) => set(({ feedback }) => {
    const key = feedbackKey(normalizeTag(playerTag), teamProfileId)
    const index = feedback.findIndex((entry) => feedbackKey(entry.playerTag, entry.teamProfileId) === key)
    const [next] = parsePlayerFeedback([{ ...(feedback[index] ?? defaultPlayerFeedback(playerTag, teamProfileId)), ...patch }])
    if (!next) return { feedback }
    return { feedback: index < 0 ? [...feedback, next] : feedback.map((entry, i) => i === index ? next : entry) }
  }),
}))
