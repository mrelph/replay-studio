import { afterEach, describe, expect, it } from 'vitest'
import { filterClips } from './clipLibrary'
import { EMPTY_CLIP_FILTER, readSmartCollections, useSmartCollectionStore } from '@/stores/smartCollectionStore'
import type { Clip } from '@/types/clip'

const clips: Clip[] = [
  { id: 'shot', name: 'Rush shot', tags: ['Player 8', 'Positive'], notes: 'Open stick in the slot', start: 7, end: 8, color: '#abcdef' },
  { id: 'entry', name: 'Zone entry', tags: ['player 8', 'Teaching'], notes: 'Watch spacing', start: 1, end: 2, color: '#abcdef' },
  { id: 'gap', name: 'Close the gap', tags: ['Positive', 'TEACHING'], notes: '', start: 4, end: 6, color: '#abcdef' },
]
const labels = new Map([['player 8', '#8 Léa Robertson-Sutherland']])

afterEach(() => useSmartCollectionStore.getState().setCollections(undefined))

describe('clip library filters', () => {
  it('searches notes, names, tags and full roster labels together', () => {
    expect(filterClips(clips, { ...EMPTY_CLIP_FILTER, query: 'robertson-sutherland SLOT' }, labels)).toEqual([clips[0]])
    expect(filterClips(clips, { ...EMPTY_CLIP_FILTER, query: 'zone lea' }, labels)).toEqual([clips[1]])
    expect(filterClips(clips, { ...EMPTY_CLIP_FILTER, query: 'gap' }, labels)).toEqual([clips[2]])
    expect(filterClips(clips, { ...EMPTY_CLIP_FILTER, query: 'missing' }, labels)).toEqual([])
  })

  it('combines search and either AND or OR tag matching in library order', () => {
    const tags = ['positive', 'Teaching']
    expect(filterClips(clips, { tags, match: 'any', query: '' }, labels)).toEqual(clips)
    expect(filterClips(clips, { tags, match: 'all', query: '' }, labels)).toEqual([clips[2]])
    expect(filterClips(clips, { tags, match: 'any', query: 'lea' }, labels)).toEqual([clips[0], clips[1]])
    expect(filterClips(clips, { tags, match: 'all', query: 'lea' }, labels)).toEqual([])
  })
})

describe('smart collections', () => {
  it('saves criteria and matches clips added after saving', () => {
    const { saveCollection, removeCollection } = useSmartCollectionStore.getState()
    const result = saveCollection(' Full roster names ', { tags: ['TEACHING', 'teaching'], match: 'all', query: ' Lea ' })
    expect(result).toMatchObject({ collection: { name: 'Full roster names', filter: { tags: ['teaching'], query: 'Lea', match: 'all' } } })
    const [collection] = useSmartCollectionStore.getState().collections
    expect(filterClips([clips[0]], collection.filter, labels)).toEqual([])
    expect(filterClips(clips, collection.filter, labels)).toEqual([clips[1]])
    expect(saveCollection('full roster names', collection.filter)).toMatchObject({ error: expect.any(String) })
    expect(saveCollection('Teaching clips', collection.filter, collection.id)).toMatchObject({ collection: { id: collection.id, name: 'Teaching clips' } })
    removeCollection(collection.id)
    expect(useSmartCollectionStore.getState().collections).toEqual([])
  })

  it('loads old and malformed project data without creating unfiltered collections', () => {
    expect(readSmartCollections(undefined)).toEqual([])
    expect(readSmartCollections([
      null,
      { id: 'a', name: 'All', filter: { tags: [false, ' '] } },
      { id: 'b', name: ' Find ', filter: { query: ' note ', match: 'invalid' } },
      { id: 'b', name: ' Duplicate ', filter: { tags: ['Positive'] } },
      { id: 'c', name: ' Find ', filter: { tags: ['Teaching'] } },
    ])).toEqual([{ id: 'b', name: 'Find', filter: { query: 'note', tags: [], match: 'any' } }])
  })
})
