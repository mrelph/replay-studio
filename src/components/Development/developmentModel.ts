import { feedbackClassification } from '@/export/feedbackPlan'
import { FEEDBACK_CLASSIFICATIONS, type FeedbackClassification } from '@/types/feedback'
import type { SeasonGame, SeasonPick } from '@/types/season'
import type { RosterPlayer } from '@/utils/rosterImport'

export interface DevelopmentScope {
  id: string
  label: string
  games: SeasonGame[]
  players: RosterPlayer[]
}

export interface DevelopmentClip extends SeasonPick {
  id: string
  skills: string[]
  classification: FeedbackClassification | null
}

export interface CoachingEntry {
  id: string
  date: string
  game: string
  comments: string
  objectives: string
}

const CLASSIFICATION_TAGS = new Set(FEEDBACK_CLASSIFICATIONS.map((classification) => classification.toLowerCase()))

export function developmentScopes(games: SeasonGame[]): DevelopmentScope[] {
  const scopes = new Map<string, DevelopmentScope>()
  const latestFirst = [...games].sort((a, b) => b.date.localeCompare(a.date))
  for (const game of latestFirst) {
    if (!game.teamId) continue
    const id = JSON.stringify([game.teamId, game.season.trim().toLowerCase()])
    const scope = scopes.get(id) ?? {
      id,
      label: [game.teamName, game.season || 'Unspecified season'].filter(Boolean).join(' · '),
      games: [],
      players: [],
    }
    scope.games.push(game)
    const playerTags = new Set(scope.players.map(({ tag }) => tag.toLowerCase()))
    scope.players.push(...game.roster.filter(({ tag }) => !playerTags.has(tag.toLowerCase())))
    scopes.set(id, scope)
  }
  return [...scopes.values()].map((scope) => ({
    ...scope,
    players: scope.players.sort((a, b) => a.name.localeCompare(b.name) || Number(a.number) - Number(b.number)),
  }))
}

export function gameLabel(game: SeasonGame) {
  return game.opponent ? `vs ${game.opponent}` : game.name
}

export function developmentClips(scope: DevelopmentScope, player: RosterPlayer): DevelopmentClip[] {
  const rosterTags = new Set(scope.players.map(({ tag }) => tag.toLowerCase()))
  const playerTag = player.tag.toLowerCase()
  return scope.games.flatMap((game) => game.clips.filter((clip) => (
    clip.tags.some((tag) => tag.toLowerCase() === playerTag)
  )).sort((a, b) => a.start - b.start).map((clip) => ({
    id: JSON.stringify([game.id, clip.id]),
    game,
    clip,
    classification: feedbackClassification(clip),
    skills: clip.tags.filter((tag) => (
      !rosterTags.has(tag.toLowerCase()) && !CLASSIFICATION_TAGS.has(tag.toLowerCase())
    )),
  })))
}

export function skillBreakdown(clips: DevelopmentClip[]) {
  const skills = new Map<string, { id: string; label: string; positive: number; improvement: number; total: number }>()
  for (const { skills: tags, classification } of clips) {
    for (const label of tags.length ? tags : ['']) {
      const id = label.toLowerCase()
      const skill = skills.get(id) ?? { id, label: label || 'Untagged', positive: 0, improvement: 0, total: 0 }
      skill.total += 1
      if (classification === 'Positive') skill.positive += 1
      if (classification === 'Improvement') skill.improvement += 1
      skills.set(id, skill)
    }
  }
  return [...skills.values()].sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
}

export function matchesSkill(clip: DevelopmentClip, skill: string | null) {
  if (skill === null) return true
  if (!skill) return clip.skills.length === 0
  return clip.skills.some((tag) => tag.toLowerCase() === skill)
}

export function gameCoachingEntries(scope: DevelopmentScope, player: RosterPlayer): CoachingEntry[] {
  return scope.games.flatMap((game) => game.feedback.filter((entry) => (
    entry.teamProfileId === game.teamId && entry.playerTag.toLowerCase() === player.tag.toLowerCase() &&
    (entry.comments.trim() || entry.objectives.trim())
  )).map((entry) => ({
    id: game.id,
    date: game.date,
    game: gameLabel(game),
    comments: entry.comments,
    objectives: entry.objectives,
  })))
}

export function comparisonDuration(before: DevelopmentClip, after: DevelopmentClip) {
  return Math.min(before.clip.end - before.clip.start, after.clip.end - after.clip.start)
}

export function comparisonSources(before: DevelopmentClip, after: DevelopmentClip, elapsed: number) {
  const offset = Math.min(Math.max(0, elapsed), comparisonDuration(before, after))
  return [before.clip.start + offset, after.clip.start + offset] as const
}
