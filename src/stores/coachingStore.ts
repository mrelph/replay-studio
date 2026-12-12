import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { bindingToString, useShortcutsStore, type ShortcutBinding } from '@/stores/shortcutsStore'
import { normalizeTag } from '@/utils/clipTags'
import { makeRosterPlayer, MAX_ROSTER_PLAYERS, readRoster, type RosterPlayer } from '@/utils/rosterImport'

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

export function readCoachingPresets(raw: unknown): CoachingPreset[] {
  if (!Array.isArray(raw)) return []
  const presets: CoachingPreset[] = []
  for (const entry of raw) {
    if (presets.length >= MAX_COACHING_PRESETS) break
    if (!entry || typeof entry.id !== 'string' || !entry.id || entry.id.length > 100 ||
      typeof entry.label !== 'string' || typeof entry.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(entry.color) ||
      ![entry.preRoll, entry.postRoll].every((roll) => Number.isFinite(roll) && roll >= 0 && roll <= 60) ||
      entry.preRoll + entry.postRoll < 0.1) continue
    const label = normalizeTag(entry.label)
    if (!label || presets.some((preset) => preset.id === entry.id || preset.label.toLowerCase() === label.toLowerCase())) continue
    const binding = typeof entry.hotkey === 'string' ? parseCoachingHotkey(entry.hotkey) : undefined
    const hotkey = binding && bindingToString(binding)
    presets.push({
      id: entry.id, label, color: entry.color, preRoll: entry.preRoll, postRoll: entry.postRoll,
      ...(hotkey && !presets.some((preset) => preset.hotkey === hotkey) ? { hotkey } : {}),
      ...(typeof entry.favorite === 'boolean' ? { favorite: entry.favorite } : {}),
    })
  }
  return presets
}

interface CoachingData {
  presets: CoachingPreset[]
  roster: RosterPlayer[]
}

interface CoachingState extends CoachingData {
  personal?: CoachingData
  setTeamScope: (scope?: { data: CoachingData; onChange: (data: CoachingData) => void }) => void
  savePreset: (draft: CoachingPreset) => string | undefined
  removePreset: (id: string) => void
  mergeRoster: (incoming: RosterPlayer[]) => string | undefined
  savePlayer: (draft: Omit<RosterPlayer, 'tag'>, existingTag?: string) => string | undefined
  removePlayer: (tag: string) => void
}

function samePlayer(a: RosterPlayer, b: RosterPlayer) {
  return a.number === b.number && a.name.toLowerCase() === b.name.toLowerCase()
}

export const useCoachingStore = create<CoachingState>()(
  persist(
    (set, get) => {
      let onTeamChange: ((data: CoachingData) => void) | undefined
      function update(patch: Partial<CoachingData>) {
        set(patch)
        const { presets, roster } = get()
        onTeamChange?.({ presets, roster })
      }
      return {
        presets: DEFAULT_COACHING_PRESETS,
        roster: [],
        setTeamScope: (scope) => {
          const { presets, roster, personal } = get()
          onTeamChange = scope?.onChange
          if (scope) set({ ...scope.data, personal: personal ?? { presets, roster } })
          else if (personal) set({ ...personal, personal: undefined })
        },
        savePreset: (draft) => {
          const { presets } = get()
          const error = validateCoachingPreset(draft, presets)
          if (error) return error
          const binding = parseCoachingHotkey(draft.hotkey ?? '')
          const preset = { ...draft, label: normalizeTag(draft.label), hotkey: binding ? bindingToString(binding) : undefined }
          if (presets.some(({ id }) => id === preset.id)) {
            update({ presets: presets.map((entry) => entry.id === preset.id ? preset : entry) })
          } else {
            if (presets.length >= MAX_COACHING_PRESETS) return `Use up to ${MAX_COACHING_PRESETS} coaching buttons.`
            update({ presets: [...presets, preset] })
          }
        },
        removePreset: (id) => update({ presets: get().presets.filter((preset) => preset.id !== id) }),
        mergeRoster: (incoming) => {
          const roster = get().roster
          const players = new Map(roster.map((player) => [player.tag.toLowerCase(), player]))
          for (const player of incoming) {
            const existing = Array.from(players.values()).find((entry) => samePlayer(entry, player))
            const key = player.tag.toLowerCase()
            if (existing) {
              if (player.position) players.set(existing.tag.toLowerCase(), { ...existing, position: player.position })
            } else if (players.has(key)) {
              return `Two players share the tag “${player.tag}”. Add a distinct jersey number.`
            } else {
              players.set(key, player)
            }
          }
          if (players.size > MAX_ROSTER_PLAYERS) return `Use up to ${MAX_ROSTER_PLAYERS} players.`
          update({ roster: Array.from(players.values()) })
        },
        savePlayer: (draft, existingTag) => {
          const { roster } = get()
          // Keep existing clip tags and line assignments linked after jersey or name edits.
          const player = makeRosterPlayer(draft.number, draft.name, draft.position, existingTag)
          if (!player) return 'Enter a player name and an optional jersey number from 0 to 999.'
          if (roster.some((entry) => entry.tag !== existingTag &&
            (entry.tag.toLowerCase() === player.tag.toLowerCase() || samePlayer(entry, player)))) {
            return 'A player already uses that name and jersey number or tag.'
          }
          if (existingTag) {
            if (!roster.some((entry) => entry.tag === existingTag)) return 'This player is no longer on the roster.'
            update({ roster: roster.map((entry) => entry.tag === existingTag ? player : entry) })
          } else {
            if (roster.length >= MAX_ROSTER_PLAYERS) return `Use up to ${MAX_ROSTER_PLAYERS} players.`
            update({ roster: [...roster, player] })
          }
        },
        removePlayer: (tag) => update({ roster: get().roster.filter((player) => player.tag !== tag) }),
      }
    },
    {
      name: 'replay-studio-coaching',
      partialize: ({ personal, presets, roster }) => personal ?? { presets, roster },
      merge: (saved, current) => {
        const data = saved as Partial<CoachingData> | undefined
        return {
          ...current,
          presets: Array.isArray(data?.presets) ? readCoachingPresets(data.presets) : current.presets,
          roster: Array.isArray(data?.roster) ? readRoster(data.roster) : current.roster,
        }
      },
    },
  ),
)
