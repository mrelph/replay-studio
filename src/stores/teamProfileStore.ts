import { create } from 'zustand'
import { DEFAULT_COACHING_PRESETS, readCoachingPresets, useCoachingStore, type CoachingPreset } from './coachingStore'
import { readKit, useGraphicsStore, type GraphicsKit } from './graphicsStore'
import { readTitleTemplates, useTitleTemplateStore, type TitleTemplate } from './titleTemplateStore'
import { useToolStore } from './toolStore'
import { DEFAULT_TEAM_COLORS } from '@/utils/graphicsPresets'
import { readRoster, type RosterPlayer } from '@/utils/rosterImport'

export const MAX_TEAM_NAME = 48
export const MAX_GAME_FIELD = 80
export const MAX_LINEUP_GROUPS = 12
export const MAX_PROFILES = 12
export const TEAM_PROFILES_STORAGE = 'replay-studio-team-profiles'

export type LineupCategory = 'forwardLines' | 'defensivePairs'
export const LINEUP_SLOTS: Record<LineupCategory, readonly string[]> = {
  forwardLines: ['Left wing', 'Center', 'Right wing'],
  defensivePairs: ['Left defense', 'Right defense'],
}

export interface LineupGroup {
  id: string
  players: string[]
}

interface TeamDetails {
  name: string
  season: string
  opponent: string
  graphics: GraphicsKit
}

export interface TeamProfile extends TeamDetails {
  id: string
  roster: RosterPlayer[]
  presets: CoachingPreset[]
  titleTemplates: TitleTemplate[]
  forwardLines: LineupGroup[]
  defensivePairs: LineupGroup[]
}

function readGroups(raw: unknown, category: LineupCategory, roster: RosterPlayer[]): LineupGroup[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  const tags = new Set(roster.map((player) => player.tag))
  const groups: LineupGroup[] = []
  for (const value of raw) {
    if (groups.length >= MAX_LINEUP_GROUPS) break
    if (!value || typeof value.id !== 'string' || !value.id || value.id.length > 100 || ids.has(value.id) || !Array.isArray(value.players)) continue
    ids.add(value.id)
    const assigned = new Set<string>()
    const players = LINEUP_SLOTS[category].map((_, slot) => {
      const tag = value.players[slot]
      if (!tags.has(tag) || assigned.has(tag)) return ''
      assigned.add(tag)
      return tag as string
    })
    groups.push({ id: value.id, players })
  }
  return groups
}

function readDetails(raw: Partial<TeamDetails>): TeamDetails | undefined {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, MAX_TEAM_NAME) : ''
  const graphics = readKit(raw.graphics)
  if (!name || !graphics) return
  return {
    name,
    season: typeof raw.season === 'string' ? raw.season.trim().slice(0, MAX_GAME_FIELD) : '',
    opponent: typeof raw.opponent === 'string' ? raw.opponent.trim().slice(0, MAX_GAME_FIELD) : '',
    graphics: { ...graphics, team: name },
  }
}

export function readTeamProfile(raw: unknown): TeamProfile | undefined {
  if (!raw || typeof raw !== 'object') return
  const team = raw as Partial<TeamProfile>
  if (typeof team.id !== 'string' || !team.id.trim() || team.id.length > 100) return
  const details = readDetails(team)
  if (!details) return
  const roster = readRoster(team.roster)
  return {
    ...details,
    id: team.id,
    roster,
    presets: Array.isArray(team.presets) ? readCoachingPresets(team.presets) : DEFAULT_COACHING_PRESETS,
    titleTemplates: readTitleTemplates(team.titleTemplates),
    forwardLines: readGroups(team.forwardLines, 'forwardLines', roster),
    defensivePairs: readGroups(team.defensivePairs, 'defensivePairs', roster),
  }
}

function readSavedProfiles(): TeamProfile[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(TEAM_PROFILES_STORAGE) ?? '[]')
    if (Array.isArray(raw)) {
      const profiles = new Map<string, TeamProfile>()
      for (const value of raw) {
        if (profiles.size >= MAX_PROFILES) break
        const team = readTeamProfile(value)
        if (team && !profiles.has(team.id)) profiles.set(team.id, team)
      }
      return Array.from(profiles.values())
    }
  } catch { /* The library may be unavailable in a restricted renderer. */ }
  return []
}

interface TeamProfileState {
  active: TeamProfile | null
  savedProfiles: TeamProfile[]
  scopeVersion: number
  loadProjectProfile: (profile?: TeamProfile) => void
  selectSavedProfile: (id: string) => void
  createProfile: () => void
  clearProfile: () => void
  saveProfile: () => string | undefined
  removeSavedProfile: (id: string) => string | undefined
  updateDetails: (details: TeamDetails) => string | undefined
  addGroup: (category: LineupCategory) => void
  removeGroup: (category: LineupCategory, id: string) => void
  assignPlayer: (category: LineupCategory, id: string, slot: number, tag: string) => void
}

export const useTeamProfileStore = create<TeamProfileState>((set, get) => {
  let previousKit: GraphicsKit | undefined

  function updateProfile(update: (active: TeamProfile) => TeamProfile) {
    const { active } = get()
    if (active) set({ active: update(active) })
  }

  function activate(profile?: TeamProfile) {
    useGraphicsStore.getState().advanceTeamRevision()
    useToolStore.getState().setTeamScope(Boolean(profile))
    useCoachingStore.getState().setTeamScope(profile && {
      data: { presets: profile.presets, roster: profile.roster },
      onChange: (data) => updateProfile((active) => ({
        ...active,
        ...data,
        forwardLines: data.roster === active.roster ? active.forwardLines : readGroups(active.forwardLines, 'forwardLines', data.roster),
        defensivePairs: data.roster === active.roster ? active.defensivePairs : readGroups(active.defensivePairs, 'defensivePairs', data.roster),
      })),
    })
    useTitleTemplateStore.getState().setTeamScope(profile && {
      templates: profile.titleTemplates,
      onChange: (titleTemplates) => updateProfile((active) => ({ ...active, titleTemplates })),
    })
    set(({ scopeVersion }) => ({ active: profile ?? null, scopeVersion: scopeVersion + 1 }))
  }

  function applyToProject(profile: TeamProfile) {
    const graphics = useGraphicsStore.getState()
    if (!get().active) previousKit = graphics.configured ? graphics.kit : undefined
    activate(profile)
    graphics.load(profile.graphics)
  }

  function writeSavedProfiles(savedProfiles: TeamProfile[]) {
    try {
      localStorage.setItem(TEAM_PROFILES_STORAGE, JSON.stringify(savedProfiles))
      set({ savedProfiles })
    } catch {
      return 'Could not save the team library. Check available storage and try again.'
    }
  }

  return {
    active: null,
    savedProfiles: readSavedProfiles(),
    scopeVersion: 0,
    loadProjectProfile: (profile) => {
      previousKit = undefined
      activate(profile)
    },
    selectSavedProfile: (id) => {
      const profile = get().savedProfiles.find((team) => team.id === id)
      if (profile) applyToProject(profile)
    },
    createProfile: () => {
      const { active } = get()
      const { presets, roster } = useCoachingStore.getState()
      const [primary, accent] = DEFAULT_TEAM_COLORS
      const graphics: GraphicsKit = active
        ? { style: 'broadcast', primary, accent, team: '', logo: '' }
        : useGraphicsStore.getState().kit
      const name = graphics.team.trim() || 'New team'
      applyToProject({
        id: crypto.randomUUID(), name, season: '', opponent: '', graphics: { ...graphics, team: name },
        presets: active ? DEFAULT_COACHING_PRESETS : presets,
        roster: active ? [] : roster,
        titleTemplates: active ? [] : useTitleTemplateStore.getState().templates,
        forwardLines: [], defensivePairs: [],
      })
    },
    clearProfile: () => {
      activate()
      useGraphicsStore.getState().load(previousKit)
      previousKit = undefined
    },
    saveProfile: () => {
      const { active, savedProfiles } = get()
      if (!active) return 'Choose a team profile first.'
      const exists = savedProfiles.some((profile) => profile.id === active.id)
      if (!exists && savedProfiles.length >= MAX_PROFILES) return `Save up to ${MAX_PROFILES} team profiles.`
      return writeSavedProfiles(exists ? savedProfiles.map((profile) => profile.id === active.id ? active : profile) : [...savedProfiles, active])
    },
    removeSavedProfile: (id) => writeSavedProfiles(get().savedProfiles.filter((profile) => profile.id !== id)),
    updateDetails: (draft) => {
      const details = readDetails(draft)
      if (!details) return 'Enter a team name and choose valid team colors.'
      const { active } = get()
      if (!active) return 'Choose a team profile first.'
      const changed = (Object.keys(details.graphics) as (keyof GraphicsKit)[])
        .some((key) => details.graphics[key] !== active.graphics[key])
      updateProfile((profile) => ({ ...profile, ...details }))
      if (changed) {
        const graphics = useGraphicsStore.getState()
        graphics.advanceTeamRevision()
        graphics.load(details.graphics)
      }
    },
    addGroup: (category) => updateProfile((profile) => {
      if (profile[category].length >= MAX_LINEUP_GROUPS) return profile
      const group = { id: crypto.randomUUID(), players: LINEUP_SLOTS[category].map(() => '') }
      return { ...profile, [category]: [...profile[category], group] }
    }),
    removeGroup: (category, id) => updateProfile((profile) => ({
      ...profile,
      [category]: profile[category].filter((group) => group.id !== id),
    })),
    assignPlayer: (category, id, slot, tag) => updateProfile((profile) => {
      if (tag && !profile.roster.some((player) => player.tag === tag)) return profile
      return {
        ...profile,
        [category]: profile[category].map((group) => {
          if (group.id !== id || (tag && group.players.some((player, index) => index !== slot && player === tag))) return group
          return { ...group, players: group.players.map((player, index) => index === slot ? tag : player) }
        }),
      }
    }),
  }
})
