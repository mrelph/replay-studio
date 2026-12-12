import { create } from 'zustand'
import { normalizeTag } from '@/utils/clipTags'

export interface ClipFilter {
  query: string
  tags: string[]
  match: 'any' | 'all'
}

export interface SmartCollection {
  id: string
  name: string
  filter: ClipFilter
}

export const EMPTY_CLIP_FILTER: ClipFilter = { query: '', tags: [], match: 'any' }
export const MAX_COLLECTION_NAME_LENGTH = 80
export const MAX_CLIP_QUERY_LENGTH = 160

export function hasClipFilter(filter: ClipFilter) {
  return !!filter.query.trim() || filter.tags.length > 0
}

interface SmartCollectionState {
  collections: SmartCollection[]
  setCollections: (data: unknown) => void
  saveCollection: (name: string, filter: ClipFilter, id?: string) => { collection: SmartCollection } | { error: string }
  removeCollection: (id: string) => void
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function normalizeFilter(data: Record<string, unknown>): ClipFilter {
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((tag): tag is string => typeof tag === 'string')
    : []
  return {
    query: typeof data.query === 'string' ? data.query.trim().slice(0, MAX_CLIP_QUERY_LENGTH) : '',
    tags: [...new Set(tags.map((tag) => normalizeTag(tag).toLowerCase()).filter(Boolean))],
    match: data.match === 'all' ? 'all' : 'any',
  }
}

export function readSmartCollections(data: unknown): SmartCollection[] {
  if (!Array.isArray(data)) return []
  const collections: SmartCollection[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const entry of data) {
    const item = record(entry)
    const rawFilter = record(item?.filter)
    if (!rawFilter || typeof item?.id !== 'string' || !item.id.trim() || typeof item.name !== 'string') continue
    const name = item.name.trim().slice(0, MAX_COLLECTION_NAME_LENGTH)
    const filter = normalizeFilter(rawFilter)
    if (!name || !hasClipFilter(filter) || ids.has(item.id) || names.has(name.toLowerCase())) continue
    collections.push({ id: item.id, name, filter })
    ids.add(item.id)
    names.add(name.toLowerCase())
  }
  return collections
}

export const useSmartCollectionStore = create<SmartCollectionState>((set, get) => ({
  collections: [],
  setCollections: (data) => set({ collections: readSmartCollections(data) }),
  saveCollection: (rawName, filter, id) => {
    const { collections } = get()
    const name = rawName.trim().slice(0, MAX_COLLECTION_NAME_LENGTH)
    if (!name) return { error: 'Enter a collection name.' }
    if (!hasClipFilter(filter)) return { error: 'Add a search term or tag first.' }
    if (collections.some((entry) => entry.id !== id && entry.name.toLowerCase() === name.toLowerCase())) {
      return { error: 'A collection already uses this name.' }
    }
    if (id && !collections.some((entry) => entry.id === id)) return { error: 'This collection was removed.' }
    const [collection] = readSmartCollections([{ id: id ?? crypto.randomUUID(), name, filter }])
    if (!collection) return { error: 'Add a search term or tag first.' }
    set({ collections: id ? collections.map((entry) => entry.id === id ? collection : entry) : [...collections, collection] })
    return { collection }
  },
  removeCollection: (id) => set(({ collections }) => ({ collections: collections.filter((entry) => entry.id !== id) })),
}))
