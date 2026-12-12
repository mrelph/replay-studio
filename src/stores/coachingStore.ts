import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { bindingToString, useShortcutsStore, type ShortcutBinding } from '@/stores/shortcutsStore'
import { normalizeTag } from '@/utils/clipTags'
import { MAX_ROSTER_PLAYERS, type RosterPlayer } from '@/utils/rosterImport'

export interface CoachingPreset {
  id: string
  label: string
  color: string
  preRoll: number
  postRoll: number
  hotkey?: string
  favorite?: boolean
}

export const FAVORITE_TAG = 'Favorite'
export const MAX_COACHING_PRESETS = 24
export const DEFAULT_COACHING_PRESETS: CoachingPreset[] = [
  { id: 'goal', label: 'Goal', color: '#22c55e', preRoll: 10, postRoll: 4, hotkey: 'Shift+G', favorite: true },
  { id: 'shot', label: 'Shot', color: '#3b82f6', preRoll: 6, postRoll: 3, hotkey: 'Shift+S', favorite: true },
  { id: 'zone-entry', label: 'Zone entry', color: '#8b5cf6', preRoll: 5, postRoll: 5, hotkey: 'Shift+E' },
  { id: 'turnover', label: 'Turnover', color: '#f59e0b', preRoll: 6, postRoll: 4, hotkey: 'Shift+U' },
]

export function parseCoachingHotkey(value: string): ShortcutBinding | undefined {
  const match = /^(shift\s*\+\s*)?([a-z])$/i.exec(value.trim())
  if (match) return { key: match[2].toLowerCase(), shift: !!match[1] }
}

export function coachingHotkeyConflict(binding: ShortcutBinding) {
  return !!useShortcutsStore.getState().getActionForKey(binding.key, false, !!binding.shift, false)
}

export function findCoachingPreset(presets: CoachingPreset[], binding: ShortcutBinding) {
  if (binding.ctrl || binding.alt || coachingHotkeyConflict(binding)) return
  return presets.find((preset) => preset.hotkey === bindingToString(binding))
}

export function validateCoachingPreset(draft: CoachingPreset, presets: CoachingPreset[]) {
  if (!normalizeTag(draft.label)) return 'Enter a name for this button.'
  if (!/^#[0-9a-f]{6}$/i.test(draft.color)) return 'Choose a button color.'
  if (![draft.preRoll, draft.postRoll].every((roll) => Number.isFinite(roll) && roll >= 0 && roll <= 60)) {
    return 'Pre-roll and post-roll must be between 0 and 60 seconds.'
  }
  if (draft.preRoll + draft.postRoll < 0.1) return 'Set at least 0.1 seconds of capture time.'
  const binding = parseCoachingHotkey(draft.hotkey ?? '')
  if (draft.hotkey?.trim() && !binding) return 'Use a letter or Shift+letter.'
  if (binding) {
    const key = bindingToString(binding)
    if (coachingHotkeyConflict(binding)) return `${key} is assigned to an editor shortcut.`
    if (presets.some((preset) => preset.id !== draft.id && preset.hotkey === key)) {
      return `${key} is assigned to another coaching button.`
    }
  }
  if (presets.some((preset) => preset.id !== draft.id && preset.label.toLowerCase() === normalizeTag(draft.label).toLowerCase())) {
    return 'A coaching button already uses that name.'
  }
}

interface CoachingState {
  presets: CoachingPreset[]
  roster: RosterPlayer[]
  savePreset: (draft: CoachingPreset) => string | undefined
  removePreset: (id: string) => void
  mergeRoster: (incoming: RosterPlayer[]) => string | undefined
  removePlayer: (tag: string) => void
}

export const useCoachingStore = create<CoachingState>()(
  persist(
    (set, get) => ({
      presets: DEFAULT_COACHING_PRESETS,
      roster: [],
      savePreset: (draft) => {
        const { presets } = get()
        const error = validateCoachingPreset(draft, presets)
        if (error) return error
        const binding = parseCoachingHotkey(draft.hotkey ?? '')
        const preset = { ...draft, label: normalizeTag(draft.label), hotkey: binding ? bindingToString(binding) : undefined }
        if (presets.some(({ id }) => id === preset.id)) {
          set({ presets: presets.map((entry) => entry.id === preset.id ? preset : entry) })
        } else {
          if (presets.length >= MAX_COACHING_PRESETS) return `Use up to ${MAX_COACHING_PRESETS} coaching buttons.`
          set({ presets: [...presets, preset] })
        }
      },
      removePreset: (id) => set(({ presets }) => ({ presets: presets.filter((preset) => preset.id !== id) })),
      mergeRoster: (incoming) => {
        const roster = get().roster
        const players = new Map(roster.map((player) => [player.tag.toLowerCase(), player]))
        for (const player of incoming) {
          const tag = player.tag.toLowerCase()
          const existing = players.get(tag)
          if (existing && (existing.number !== player.number || existing.name.toLowerCase() !== player.name.toLowerCase())) {
            return `Two players share the tag “${player.tag}”. Add a distinct jersey number.`
          }
          if (!existing) players.set(tag, player)
        }
        if (players.size > MAX_ROSTER_PLAYERS) return `Use up to ${MAX_ROSTER_PLAYERS} players.`
        set({ roster: Array.from(players.values()) })
      },
      removePlayer: (tag) => set(({ roster }) => ({ roster: roster.filter((player) => player.tag !== tag) })),
    }),
    { name: 'replay-studio-coaching' },
  ),
)
