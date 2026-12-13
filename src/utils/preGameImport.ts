import { DEFAULT_COACHING_PRESETS } from '@/stores/coachingStore'
import { useClipStore, CLIP_COLORS } from '@/stores/clipStore'
import { useGraphicsStore } from '@/stores/graphicsStore'
import { usePreGameStore } from '@/stores/preGameStore'
import { readTeamProfile, useTeamProfileStore, type TeamProfile } from '@/stores/teamProfileStore'
import type { Clip } from '@/types/clip'
import type { PreGameLink, PreGamePlay, PreGameSnapshot } from '@/types/preGame'
import { clampNotes, normalizeTags } from './clipTags'
import { anchorIssue, suggestCut } from './preGameCuts'
import { playerLabel } from './rosterImport'

export const teamKey = (game: PreGameSnapshot) => 'pregame-' + game.teamId
export const sourceKey = (game: PreGameSnapshot, play: PreGamePlay) =>
  ['pregame', game.teamId, game.gameId, play.kind, play.id].map(encodeURIComponent).join(':')

// Clip tags have a 24-character limit. Keep the complete source identity in
// the project snapshot and use a stable, case-insensitive tag across games.
export function playerKey(id: string) {
  let a = 2166136261, b = 5381
  for (const char of id) {
    a = Math.imul(a ^ char.charCodeAt(0), 16777619)
    b = Math.imul(b, 33) ^ char.charCodeAt(0)
  }
  return 'pg-' + (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36)
}

function gameProfile(game: PreGameSnapshot, previous: TeamProfile | null) {
  const id = teamKey(game)
  const same = previous?.id === id ? previous : undefined
  const tags = new Map(game.roster.map(player => [player.id, playerKey(player.id)]))
  const roster = game.roster.map(player => ({ ...player, tag: tags.get(player.id)! }))
  const groups = (kind: 'forwardLines' | 'defensivePairs') => game.lines.filter(line => line.kind === kind)
    .map(line => ({ id: line.id, players: line.players.map(key => key && tags.get(key) || '') }))
  const profile = readTeamProfile({
    id, name: game.teamName, season: game.season || same?.season || '', opponent: game.opponent,
    graphics: { ...useGraphicsStore.getState().kit, team: game.teamName }, roster,
    presets: same?.presets ?? DEFAULT_COACHING_PRESETS, titleTemplates: same?.titleTemplates ?? [],
    forwardLines: groups('forwardLines'), defensivePairs: groups('defensivePairs'),
  })
  if (!profile || profile.roster.length !== roster.length) throw new Error('The roster contains invalid or conflicting players.')
  return profile
}

export function applyPreGame(link: PreGameLink, duration: number, selected: Set<string>, updateRoster: boolean) {
  const { game, anchors, mediaId, before, after } = link
  const problem = anchorIssue(anchors, duration)
  if (problem) throw new Error(problem)
  const { active, loadProjectProfile } = useTeamProfileStore.getState()
  const profile = updateRoster ? gameProfile(game, active) : active
  if (profile?.id !== teamKey(game)) throw new Error('Confirm the new game roster first.')
  const { clips, setClips, selectClip } = useClipStore.getState()
  const existing = new Set(clips.map(c => c.id))
  const labels = new Map(profile.roster.map(p => [p.tag, playerLabel(p)]))
  const additions: Clip[] = []
  for (const play of game.plays) {
    const id = sourceKey(game, play)
    if (!selected.has(id) || existing.has(id)) continue
    const cut = suggestCut(play, anchors, mediaId, duration, before, after)
    if ('reason' in cut) throw new Error(cut.reason)
    const players = play.playerIds.map(playerKey).filter(key => labels.has(key))
    const names = players.map(tag => labels.get(tag)).join(', ')
    additions.push({
      id, start: cut.start, end: cut.end,
      name: [play.period == null ? '' : 'P' + play.period, play.kind === 'shift' ? 'Shift' : play.label, names].filter(Boolean).join(' · '),
      notes: clampNotes(play.note), color: CLIP_COLORS[(clips.length + additions.length) % CLIP_COLORS.length],
      tags: normalizeTags([...players, play.kind === 'shift' ? 'Shift' : play.label, ...(play.period == null ? [] : ['P' + play.period])]),
    })
  }
  additions.sort((a,b) => a.start - b.start)
  if (updateRoster) {
    loadProjectProfile(profile)
    useGraphicsStore.getState().load(profile.graphics)
  }
  usePreGameStore.setState({ link })
  if (additions.length) {
    setClips([...clips, ...additions])
    selectClip(additions[0].id)
  }
  return additions
}
