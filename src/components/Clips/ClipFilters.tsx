import { useMemo, useState } from 'react'
import { BookmarkPlus, ChevronDown, Pencil, Search, Tag, Trash2, X } from 'lucide-react'
import { FAVORITE_TAG } from '@/stores/coachingStore'
import {
  hasClipFilter, MAX_CLIP_QUERY_LENGTH, MAX_COLLECTION_NAME_LENGTH, useSmartCollectionStore,
  type ClipFilter, type SmartCollection,
} from '@/stores/smartCollectionStore'
import { Button, IconButton, Select } from '@/components/ui'
import type { RosterPlayer } from '@/utils/rosterImport'
import { PlayerPicker } from './CoachingPanel'
import { TagChip } from './TagChip'

function sameCriteria(left: ClipFilter, right: ClipFilter) {
  return left.query.trim() === right.query.trim() &&
    left.match === right.match &&
    left.tags.length === right.tags.length &&
    left.tags.every((tag) => right.tags.includes(tag))
}

export function ClipFilters({ filter, onFilter, collection, onCollection, allTags, roster, tagLabels, filteredCount, totalCount }: {
  filter: ClipFilter
  onFilter: (filter: ClipFilter) => void
  collection?: SmartCollection
  onCollection: (collection?: SmartCollection) => void
  allTags: string[]
  roster: RosterPlayer[]
  tagLabels: Map<string, string>
  filteredCount: number
  totalCount: number
}) {
  const collections = useSmartCollectionStore((state) => state.collections)
  const saveCollection = useSmartCollectionStore((state) => state.saveCollection)
  const removeCollection = useSmartCollectionStore((state) => state.removeCollection)
  const [editing, setEditing] = useState<'new' | 'update' | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  const tags = useMemo(() => {
    const tagByKey = new Map(allTags.map((tag) => [tag.toLowerCase(), tag]))
    for (const tag of filter.tags) if (!tagByKey.has(tag)) tagByKey.set(tag, tag)
    return [...tagByKey.values()]
  }, [allTags, filter.tags])
  const knownTags = new Set(tags.map((tag) => tag.toLowerCase()))
  const rosterWithClips = roster.filter((player) => knownTags.has(player.tag.toLowerCase()))
  const filtered = hasClipFilter(filter)
  const selection = collection ? `collection:${collection.id}` : filtered ? 'custom' : ''

  function toggleTag(tag: string) {
    const key = tag.toLowerCase()
    onFilter({
      ...filter,
      tags: filter.tags.includes(key) ? filter.tags.filter((tag) => tag !== key) : [...filter.tags, key],
    })
  }

  function editCollection(mode: 'new' | 'update') {
    setEditing(mode)
    setName(mode === 'update' ? collection?.name ?? '' : '')
    setError('')
  }

  return (
    <div className="border-b border-border-subtle bg-surface-elevated">
      <div className="space-y-1.5 px-3 pt-2">
        <div className="flex items-center gap-1.5 rounded-md border border-border bg-surface-sunken px-2 focus-within:ring-1 focus-within:ring-accent">
          <Search className="h-3.5 w-3.5 shrink-0 text-text-secondary" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search clips"
            placeholder="Search clips, players, notes…"
            value={filter.query}
            maxLength={MAX_CLIP_QUERY_LENGTH}
            onChange={(event) => onFilter({ ...filter, query: event.target.value })}
            className="h-7 min-w-0 flex-1 bg-transparent text-xs text-text-primary outline-none placeholder:text-text-tertiary"
          />
        </div>
        <div className="flex min-w-0 items-center gap-1">
          <Select
            aria-label="Smart collections"
            title="Smart collections"
            value={selection}
            onChange={(event) => {
              setEditing(null)
              onCollection(collections.find((entry) => `collection:${entry.id}` === event.target.value))
            }}
            className="min-w-0 flex-1 truncate !px-1.5 !py-1 !text-xs"
          >
            <option value="">All clips</option>
            {!collection && filtered && <option value="custom" disabled>Custom filters</option>}
            {collections.map((entry) => (
              <option key={entry.id} value={`collection:${entry.id}`}>
                {entry.name}{entry.id === collection?.id && !sameCriteria(entry.filter, filter) ? ' · edited' : ''}
              </option>
            ))}
          </Select>
          <IconButton type="button" size="sm" title="Save smart collection" aria-label="Save smart collection" disabled={!filtered} onClick={() => editCollection('new')}>
            <BookmarkPlus className="h-3.5 w-3.5" />
          </IconButton>
          {collection && (
            <IconButton type="button" size="sm" title="Edit smart collection" aria-label="Edit smart collection" disabled={!filtered} onClick={() => editCollection('update')}>
              <Pencil className="h-3.5 w-3.5" />
            </IconButton>
          )}
        </div>
        {editing && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const result = saveCollection(name, filter, editing === 'update' ? collection?.id : undefined)
              if ('error' in result) {
                setError(result.error)
                return
              }
              onCollection(result.collection)
              setEditing(null)
            }}
            className="space-y-1 rounded-md border border-border-subtle p-1.5"
          >
            <div className="flex items-center gap-1">
              <input
                aria-label="Collection name"
                placeholder="Collection name"
                autoFocus
                value={name}
                maxLength={MAX_COLLECTION_NAME_LENGTH}
                onChange={(event) => { setName(event.target.value); setError('') }}
                className="h-7 min-w-0 flex-1 rounded border border-border bg-surface-sunken px-1.5 text-xs text-text-primary"
              />
              <Button type="submit" size="sm" className="!px-1.5">{editing === 'new' ? 'Save' : 'Update'}</Button>
              {editing === 'update' && collection && (
                <IconButton
                  type="button"
                  size="sm"
                  title="Delete smart collection"
                  aria-label="Delete smart collection"
                  className="hover:!text-error"
                  onClick={() => {
                    removeCollection(collection.id)
                    onCollection()
                    setEditing(null)
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </IconButton>
              )}
              <IconButton type="button" size="sm" aria-label="Cancel collection edit" title="Cancel collection edit" onClick={() => setEditing(null)}>
                <X className="h-3.5 w-3.5" />
              </IconButton>
            </div>
            {error && <p role="alert" className="text-xs text-error">{error}</p>}
          </form>
        )}
      </div>
      <details className="group px-3 py-2">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded text-xs text-text-secondary hover:text-text-primary">
          <Tag className="h-3 w-3" />
          <span>{rosterWithClips.length > 0 ? 'Filter by tag or player' : 'Filter by tag'}</span>
          {filtered && <span aria-live="polite" className="text-[11px]">{filteredCount} of {totalCount}</span>}
          <ChevronDown className="ml-auto h-3.5 w-3.5 group-open:rotate-180" />
        </summary>
        <div className="mt-2 space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <Select
              aria-label="Tag match mode"
              value={filter.match}
              onChange={(event) => onFilter({ ...filter, match: event.target.value === 'all' ? 'all' : 'any' })}
              className="!px-1.5 !py-1 !text-xs"
            >
              <option value="any">Match any tag (OR)</option>
              <option value="all">Match all tags (AND)</option>
            </Select>
            {filtered && (
              <button type="button" onClick={() => { onCollection(); setEditing(null) }} className="rounded px-1.5 text-xs text-text-secondary hover:text-text-primary">
                Clear filters
              </button>
            )}
          </div>
          <PlayerPicker label="Filter by roster player" roster={rosterWithClips} selected={filter.tags} onToggle={toggleTag} />
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
            {tags.filter((tag) => !tagLabels.has(tag.toLowerCase()) || filter.tags.includes(tag.toLowerCase())).map((tag) => (
              <TagChip key={tag} tag={tag} label={tag.toLowerCase() === FAVORITE_TAG.toLowerCase() ? 'Favorites' : tagLabels.get(tag.toLowerCase())} active={filter.tags.includes(tag.toLowerCase())} onClick={() => toggleTag(tag)} />
            ))}
          </div>
        </div>
      </details>
    </div>
  )
}
