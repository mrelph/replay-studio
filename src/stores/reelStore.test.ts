import { beforeEach, describe, expect, it } from 'vitest'
import { parseNamedReels, useReelStore, type ReelOptions } from './reelStore'

const options: ReelOptions = { titleCards: true, cardSeconds: 2.5, quality: 'medium', saveIndividual: true, saveEditable: false }

describe('project reels', () => {
  beforeEach(() => useReelStore.getState().load(undefined))

  it('keeps distinct named reels and updates one by ID without changing the others', () => {
    const { save, remove, load } = useReelStore.getState()
    const first = save({ name: ' Player 19 ', clipIds: ['b', 'a'], options })
    const second = save({ name: 'Power play', clipIds: ['c'], options })
    if (!('reel' in first) || !('reel' in second)) throw new Error('Failed to save fixture')

    expect(save({ name: 'PLAYER 19', clipIds: [], options })).toEqual({ error: 'A saved reel already uses this name.' })
    const edited = save({ name: 'Player 19 revised', clipIds: ['a', 'b'], options }, first.reel.id)
    if (!('reel' in edited)) throw new Error(edited.error)
    expect(edited.reel.id).toBe(first.reel.id)
    expect(edited.reel.clipIds).toEqual(['a', 'b'])
    expect(useReelStore.getState().reels).toEqual([edited.reel, second.reel])
    load(JSON.parse(JSON.stringify(useReelStore.getState().reels)))
    expect(useReelStore.getState().reels).toEqual([edited.reel, second.reel])
    remove(first.reel.id)
    expect(useReelStore.getState().reels).toEqual([second.reel])
  })

  it('defaults a legacy project to no reels and sanitizes malformed saved entries', () => {
    expect(parseNamedReels(undefined)).toEqual([])
    expect(parseNamedReels([
      null,
      { id: 'a', name: ' Player 7 ', clipIds: ['keep', 42, 'keep', '', 'missing'], options: { cardSeconds: 500, quality: 'other' } },
      { id: 'a', name: 'Duplicate ID', clipIds: [] },
      { id: 'b', name: '  ', clipIds: [] },
    ])).toEqual([{
      id: 'a', name: 'Player 7', clipIds: ['keep', 'missing'],
      options: { titleCards: false, cardSeconds: 5, quality: 'high', saveIndividual: false, saveEditable: true },
    }])
  })
})
