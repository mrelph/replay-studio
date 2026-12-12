import { describe, expect, it } from 'vitest'
import { emptyFilter, findPlays, gameFromFile, pickKey, restorePicks } from './library'
import { computeFrameSignature } from '@/export/spanBuilder'

function game(name: string) {
  return gameFromFile('/' + name, { source: '/film 1.mp4', json: JSON.stringify({
    version: '1.9', name, annotations: [], createdAt: '2026-12-01T00:00:00Z',
    clips: [{ id: 'same', name: 'Rush', start: 0, end: 3, tags:['#4 Sam','Positive'], notes:'Wide entry' }],
    playerFeedback: [{ playerTag: '#4 Sam', teamProfileId: 'another', comments: 'private' }],
  }) }, {season:'26', opponent:name})
}

describe('season catalog', () => {
  const games = [game('Frost'),game('Thunder')]
  it('matches across game details, tags and notes', () => {
    expect(findPlays(games,{...emptyFilter,query:'Thunder Sam wide',tags:['positive']})).toHaveLength(1)
    expect(findPlays(games,{...emptyFilter,query:'Sam',tags:['Positive','Goal']})).toHaveLength(0)
    expect(findPlays(games,{...emptyFilter,query:'Sam',match:'any',tags:['Positive','Goal']})).toHaveLength(2)
    expect(findPlays(games,{...emptyFilter,season:'25'})).toHaveLength(0)
  })
  it('restores exact project+clip order even with duplicate clip IDs or missing projects', () => {
    const keys = findPlays(games,emptyFilter).map(pickKey).reverse()
    expect(restorePicks(games,keys).map(x => x.game.name)).toEqual(['Thunder','Frost'])
    expect(restorePicks(games.slice(1),keys)).toHaveLength(1)
    expect(games[0].feedback).toEqual([])
    expect(games[0].videoUrl).toBe('local-video://video/%2Ffilm%201.mp4')
  })
  it('samples linear tactical movements through a frozen frame', () => {
    const graphic = {id:'play',toolType:'tactical-play',startTime:1,endTime:1.03,drawIn:3}
    const [state] = computeFrameSignature([graphic],1,12,()=>1.5)
    expect(state.revealSteps).toBe(90)
    expect(state.revealBucket).toBe(45)
  })
})
