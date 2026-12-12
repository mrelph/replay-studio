import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultPlayerFeedback } from '@/stores/feedbackStore'
import type { SeasonGame } from '@/types/season'
import type { RosterPlayer } from '@/utils/rosterImport'
import { comparisonDuration, comparisonSources, developmentClips, developmentScopes, gameCoachingEntries, matchesSkill, skillBreakdown } from './developmentModel'
import { developmentReport } from './developmentReport'
import { EMPTY_JOURNAL, journalKey, useDevelopmentStore } from './developmentStore'

const player: RosterPlayer = { name: 'Avery', number: '9', tag: '#9 Avery' }
const teammate: RosterPlayer = { name: 'Cameron', number: '17', tag: '#17 Cameron' }

function game(id: string, overrides: Partial<SeasonGame> = {}): SeasonGame {
  return {
    id,
    projectPath: `/games/${id}.replay`,
    name: id,
    teamId: 'team-1',
    teamName: 'Hawks',
    season: '2026',
    opponent: '',
    date: '2026-02-01',
    score: '',
    videoPath: `/games/${id}.mp4`,
    videoUrl: `local-video://${id}`,
    roster: [player, teammate],
    clips: [{ id: 'clip-1', name: 'Rush', start: 10, end: 18, color: '#fff', tags: [player.tag, 'Skating', 'Positive'], notes: '' }],
    feedback: [],
    ...overrides,
  }
}

describe('player development', () => {
  beforeEach(() => {
    localStorage.clear()
    useDevelopmentStore.setState({ journals: {} })
  })

  it('groups games and roster history by team identity and season, even when names overlap', () => {
    const [scope, otherTeam, otherSeason] = developmentScopes([
      game('one', { roster: [player] }), game('two', { roster: [teammate] }),
      game('another team', { teamId: 'team-2' }), game('another season', { season: '2025' }), game('teamless', { teamId: '' }),
    ])
    expect(scope.games.map(({ id }) => id)).toEqual(['one', 'two'])
    expect(scope.players).toEqual([player, teammate])
    expect(new Set([scope.id, otherTeam.id, otherSeason.id]).size).toBe(3)
    expect(journalKey(scope.id, player.tag.toUpperCase())).toBe(journalKey(scope.id, player.tag))
    expect(journalKey(scope.id, player.tag)).not.toBe(journalKey(otherTeam.id, player.tag))
  })

  it('retains same-ID clips in different games and counts case-insensitive skill tags by classification', () => {
    const first = game('one')
    const second = game('two', {
      date: '2026-03-01',
      clips: [
        { ...first.clips[0], tags: [player.tag.toUpperCase(), teammate.tag, 'skating', 'Improvement'] },
        { ...first.clips[0], id: 'untagged', tags: [player.tag] },
        { ...first.clips[0], id: 'teammate-only', tags: [teammate.tag, 'Skating', 'Positive'] },
      ],
    })
    const clips = developmentClips(developmentScopes([first, second])[0], player)
    expect(new Set(clips.map(({ id }) => id)).size).toBe(3)
    expect(skillBreakdown(clips)).toEqual([
      { id: 'skating', label: 'skating', total: 2, positive: 1, improvement: 1 },
      { id: '', label: 'Untagged', total: 1, positive: 0, improvement: 0 },
    ])
    expect(clips.filter((clip) => matchesSkill(clip, ''))).toHaveLength(1)
    expect(clips.filter((clip) => matchesSkill(clip, null))).toHaveLength(3)
  })

  it('limits both comparison offsets to the shorter clip', () => {
    const first = game('one')
    const second = game('two', { clips: [{ ...first.clips[0], start: 40, end: 43 }] })
    const [before, after] = developmentClips(developmentScopes([first, second])[0], player)
    expect(comparisonDuration(before, after)).toBe(3)
    expect(comparisonSources(before, after, 1.5)).toEqual([11.5, 41.5])
    expect(comparisonSources(before, after, 4)).toEqual([13, 43])
    expect(comparisonSources(before, after, -1)).toEqual([10, 40])
  })

  it('persists notes and objective progress while keeping other team seasons and players independent', async () => {
    const [scope] = developmentScopes([game('one')])
    const key = journalKey(scope.id, player.tag)
    const store = useDevelopmentStore.getState()
    expect(store.addNote(key, '  Head up in transition. ', 'vs Wolves')).toBe(true)
    expect(store.addObjective(key, 'Scan before receiving')).toBe(true)
    const { id } = useDevelopmentStore.getState().journals[key].objectives[0]
    expect(store.updateObjective(key, id, 'In progress', 'Improved in the third')).toBe(true)
    expect(store.updateObjective(key, id, 'Achieved', '')).toBe(true)
    vi.resetModules()
    const { useDevelopmentStore: reloaded } = await import('./developmentStore')
    const restored = reloaded.getState().journals
    expect(restored[key].notes[0]).toMatchObject({ comments: 'Head up in transition.', game: 'vs Wolves' })
    expect(restored[key].objectives[0].updates.map(({ status }) => status)).toEqual(['Planned', 'In progress', 'Achieved'])
    expect(restored[journalKey(scope.id, teammate.tag)]).toBeUndefined()
    expect(restored[journalKey('other-season', player.tag)]).toBeUndefined()
  })

  it('includes clips and team-scoped feedback across games in a report and escapes supplied HTML', () => {
    const malicious = '<img src=x onerror=alert(1)>'
    const first = game('Wolves', {
      feedback: [
        { ...defaultPlayerFeedback(player.tag, 'team-1'), comments: malicious, objectives: 'Look up' },
        { ...defaultPlayerFeedback(player.tag, 'another-team'), comments: 'Wrong team' },
      ],
    })
    const second = game('Bears', { clips: [{ ...first.clips[0], name: malicious, notes: 'Skate & turn' }] })
    const [scope] = developmentScopes([first, second])
    const report = developmentReport(malicious, scope.label, developmentClips(scope, player), EMPTY_JOURNAL, gameCoachingEntries(scope, player))
    const document = new DOMParser().parseFromString(report, 'text/html')
    expect(document.querySelector('h1')?.textContent).toBe(malicious)
    expect(document.querySelectorAll('img, script, link, video')).toHaveLength(0)
    expect(document.querySelectorAll('h3')).toHaveLength(2)
    expect(document.body.textContent).toContain('Look up')
    expect(document.body.textContent).toContain('Skate & turn')
    expect(document.body.textContent).not.toContain('Wrong team')
  })
})
