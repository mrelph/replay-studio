import { create } from 'zustand'
import { clampCardSeconds, DEFAULT_CARD_SECONDS, type ReelPlanOptions } from '@/export/reelPlan'
import type { ClipExportQuality } from '@/types/clip'

export interface ReelOptions extends ReelPlanOptions {
  quality: ClipExportQuality
  saveIndividual: boolean
  saveEditable: boolean
}

export interface NamedReel {
  id: string
  name: string
  /** IDs of included clips, in reel order. */
  clipIds: string[]
  options: ReelOptions
}

type ReelDraft = Omit<NamedReel, 'id'>
type SaveResult = { reel: NamedReel } | { error: string }

interface ReelState {
  reels: NamedReel[]
  load: (data: unknown) => void
  save: (draft: ReelDraft, id?: string) => SaveResult
  remove: (id: string) => void
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function parseNamedReels(data: unknown): NamedReel[] {
  if (!Array.isArray(data)) return []
  const ids = new Set<string>()
  const reels: NamedReel[] = []
  for (const entry of data) {
    const reel = record(entry)
    if (!reel || typeof reel.id !== 'string' || !reel.id.trim() || ids.has(reel.id)) continue
    if (typeof reel.name !== 'string' || !reel.name.trim() || !Array.isArray(reel.clipIds)) continue

    const options = record(reel.options)
    const cardSeconds = typeof options?.cardSeconds === 'number' ? options.cardSeconds : DEFAULT_CARD_SECONDS
    const quality = options?.quality
    reels.push({
      id: reel.id,
      name: reel.name.trim(),
      clipIds: [...new Set(reel.clipIds.filter((id): id is string => typeof id === 'string' && !!id.trim()))],
      options: {
        titleCards: options?.titleCards === true,
        cardSeconds: clampCardSeconds(cardSeconds),
        quality: quality === 'medium' || quality === 'low' ? quality : 'high',
        saveIndividual: options?.saveIndividual === true,
        saveEditable: options?.saveEditable !== false,
      },
    })
    ids.add(reel.id)
  }
  return reels
}

export function reelNameError(name: string, reels: NamedReel[], id?: string): string | undefined {
  const key = name.trim().toLowerCase()
  if (!key) return 'Enter a reel name.'
  if (reels.some((reel) => reel.id !== id && reel.name.toLowerCase() === key)) {
    return 'A saved reel already uses this name.'
  }
}

export const useReelStore = create<ReelState>((set, get) => ({
  reels: [],
  load: (data) => set({ reels: parseNamedReels(data) }),
  save: (draft, id) => {
    const { reels } = get()
    const error = reelNameError(draft.name, reels, id)
    if (error) return { error }
    if (id && !reels.some((reel) => reel.id === id)) return { error: 'This reel is no longer in the project.' }
    const [reel] = parseNamedReels([{ ...draft, id: id ?? crypto.randomUUID() }])
    set({ reels: id ? reels.map((entry) => entry.id === id ? reel : entry) : [...reels, reel] })
    return { reel }
  },
  remove: (id) => set(({ reels }) => ({ reels: reels.filter((reel) => reel.id !== id) })),
}))
