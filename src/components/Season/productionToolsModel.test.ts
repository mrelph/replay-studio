import { describe, expect, it } from 'vitest'
import { developmentScopes } from '@/components/Development/developmentModel'
import { EMPTY_JOURNAL, journalKey } from '@/components/Development/developmentStore'
import { defaultPlayerFeedback } from '@/stores/feedbackStore'
import type { SeasonGame } from '@/types/season'
import { pickKey, restorePicks } from './library'
import { packageClips, readSeasonReels, seasonBackup } from './productionToolsModel'

const player = { name: 'Sam', number: '4', tag: '#4 Sam' }
const teammate = { name: 'Lee', number: '8', tag: '#8 Lee' }

function game(id: string): SeasonGame {
  return {
    id, name: id, projectPath: `/${id}.rsproj`, teamId: 'hawks', teamName: 'Hawks', season: '2026',
    opponent: 'Wolves', date: '2026-12-01', score: '4–3', videoPath: `/${id}.mp4`, videoUrl: `local-video://video/${id}`,
    roster: [player, teammate], feedback: [],
    clips: [{ id: 'shared-id', name: 'Rush', start: 1, end: 2, color: '#fff', tags: [player.tag, teammate.tag], notes: 'Wide entry' }],
  }
}

describe('season production tools', () => {
  it('applies a player’s exclusion only to the matching game and team', () => {
    const first = game('first')
    const second = game('second')
    first.feedback = [{ ...defaultPlayerFeedback(player.tag.toUpperCase(), first.teamId), excludedClipIds: ['shared-id'] }]
    second.feedback = [{ ...defaultPlayerFeedback(player.tag, 'other-team'), excludedClipIds: ['shared-id'] }]
    const [scope] = developmentScopes([first, second])
    expect(packageClips(scope, player).map(({ game }) => game.id)).toEqual(['second'])
    expect(packageClips(scope, teammate).map(({ game }) => game.id)).toEqual(['first', 'second'])
  })

  it('preserves multi-game reel order and serializes local season data', () => {
    const games = [game('first'), game('second')]
    const keys = [...games].reverse().map((game) => pickKey({ game, clip: game.clips[0] }))
    const reels = readSeasonReels([{ name: 'Rushes', keys: [...keys, keys[0]] }, { name: 'rushes', keys: [keys[0]] }])
    expect(reels).toEqual([{ name: 'Rushes', keys }])
    expect(restorePicks(games, reels[0].keys).map(({ game }) => game.id)).toEqual(['second', 'first'])

    const [scope] = developmentScopes(games)
    const journals = { [journalKey(scope.id, player.tag)]: EMPTY_JOURNAL }
    const data = new Map([
      ['replay-season-library-v1', JSON.stringify({ collections: [], reel: keys })],
      ['replay-presentations-v1', JSON.stringify([{ name: 'Pregame', items: [] }])],
    ])
    const backup = JSON.parse(JSON.stringify(seasonBackup(games, reels, journals, { getItem: (key) => data.get(key) ?? null })))
    expect(backup).toMatchObject({
      schema: 'replay-studio-season-backup', version: 1, reels, developmentJournal: journals,
      games: [{ score: '4–3', videoPath: '/first.mp4' }, { score: '4–3', videoPath: '/second.mp4' }],
      settings: { reel: keys }, presentations: [{ name: 'Pregame' }],
    })
    expect(backup.games[0]).not.toHaveProperty('videoUrl')
  })
})
