import { useReelStore } from '@/stores/reelStore'
import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import {
  ChevronLeft, ChevronRight, ChevronUp, ChevronDown, ChevronsLeft, ChevronsRight,
  Pencil, Trash2, Play, Repeat, Plus, Download, Scissors, Clapperboard, Film,
  Settings2, Star, StickyNote, Tag, LayoutGrid, List, ListChecks, Square,
} from 'lucide-react'
import { useClipStore } from '@/stores/clipStore'
import { useClipPrefsStore } from '@/stores/clipPrefsStore'
import { cueReviewClip, startClipReview, stopClipReview, useClipReviewStore } from '@/stores/clipReviewStore'
import { useVideoStore } from '@/stores/videoStore'
import { useShortcutKeyLabel } from '@/stores/shortcutsStore'
import { FAVORITE_TAG, useCoachingStore } from '@/stores/coachingStore'
import { EMPTY_CLIP_FILTER, hasClipFilter, useSmartCollectionStore, type ClipFilter, type SmartCollection } from '@/stores/smartCollectionStore'
import { Button, IconButton, Kbd, toast } from '@/components/ui'
import { hashTagColorClass, MAX_TAGS_PER_CLIP } from '@/utils/clipTags'
import { CLIP_CLASSIFICATIONS, filterClips } from '@/utils/clipLibrary'
import type { Clip } from '@/types/clip'
import { createClipThumbnailLoader } from './clipThumbnails'
import CoachingPanel, { PlayerPicker } from './CoachingPanel'
import { playerLabel, type RosterPlayer } from '@/utils/rosterImport'
import { BulkClipEditor } from './BulkClipEditor'
import { ClipFilters } from './ClipFilters'
import { TagChip } from './TagChip'

/** mm:ss.f (tenths of a second), used for clip timecodes and durations. */
function formatClipTimecode(seconds: number): string {
  const total = Math.max(0, seconds)
  const minutes = Math.floor(total / 60)
  const wholeSeconds = Math.floor(total % 60)
  const tenths = Math.floor((total - Math.floor(total)) * 10)
  return `${minutes}:${wholeSeconds.toString().padStart(2, '0')}.${tenths}`
}

/** All tags in use across a project's clips, case-insensitively deduped (keeping the first casing seen). */
function collectAllTags(clips: Clip[]): string[] {
  const byKey = new Map<string, string>(CLIP_CLASSIFICATIONS.map((tag) => [tag.toLowerCase(), tag]))
  for (const clip of clips) {
    for (const tag of clip.tags) {
      const key = tag.toLowerCase()
      if (!byKey.has(key)) byKey.set(key, tag)
    }
  }
  return Array.from(byKey.values())
}

/** Pre/post-roll used by "Mark moment" (X). */
function MarkMomentSettings() {
  const preRoll = useClipPrefsStore((s) => s.preRoll)
  const postRoll = useClipPrefsStore((s) => s.postRoll)
  const setPreRoll = useClipPrefsStore((s) => s.setPreRoll)
  const setPostRoll = useClipPrefsStore((s) => s.setPostRoll)
  const shortcutLabel = useShortcutKeyLabel('clip.markMoment')
  return (
    <div className="px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-text-secondary">
        <span>Mark moment</span>
        {shortcutLabel && <Kbd>{shortcutLabel}</Kbd>}
      </div>
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1 text-xs text-text-secondary">
          Pre-roll
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            value={preRoll}
            onChange={(e) => setPreRoll(parseFloat(e.target.value) || 0)}
            aria-label="Pre-roll seconds"
            className="w-12 px-1.5 py-0.5 bg-surface-sunken text-text-primary text-xs rounded border border-border focus:outline-none focus:border-accent"
          />
          s
        </label>
        <label className="flex items-center gap-1 text-xs text-text-secondary">
          Post-roll
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            value={postRoll}
            onChange={(e) => setPostRoll(parseFloat(e.target.value) || 0)}
            aria-label="Post-roll seconds"
            className="w-12 px-1.5 py-0.5 bg-surface-sunken text-text-primary text-xs rounded border border-border focus:outline-none focus:border-accent"
          />
          s
        </label>
      </div>
    </div>
  )
}

/** Tags that auto-apply to every newly marked/added clip (Shift+C and X). */
function StickyTagsControl() {
  const stickyTags = useClipPrefsStore((s) => s.stickyTags)
  const toggleStickyTag = useClipPrefsStore((s) => s.toggleStickyTag)
  const [draft, setDraft] = useState('')

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      const trimmed = draft.trim()
      if (trimmed) {
        toggleStickyTag(trimmed)
        setDraft('')
      }
    }
  }

  return (
    <div className="px-3 pb-2">
      <div className="flex items-center gap-1.5 mb-1.5">
        <Tag className="w-3 h-3 text-text-secondary" />
        <span className="text-xs font-medium text-text-secondary">Sticky tags</span>
      </div>
      <div className="flex items-center gap-1 flex-wrap px-1.5 py-1 bg-surface-sunken rounded border border-border-subtle focus-within:ring-1 focus-within:ring-accent">
        {stickyTags.map((tag) => (
          <TagChip key={tag} tag={tag} onRemove={() => toggleStickyTag(tag)} />
        ))}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Add sticky tag…"
          aria-label="Add sticky tag"
          className="flex-1 min-w-[5rem] bg-transparent text-xs text-text-primary focus:outline-none placeholder:text-text-tertiary"
        />
      </div>
    </div>
  )
}

type ObserveThumbnail = ReturnType<typeof createClipThumbnailLoader>

function ClipThumbnail({ clip, onSelect, observe, fullWidth }: {
  clip: Clip
  onSelect: () => void
  observe: ObserveThumbnail
  fullWidth: boolean
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const time = clip.start + (clip.end - clip.start) / 2
  const [frame, setFrame] = useState<{ time: number; observe: ObserveThumbnail; src: string }>()
  const src = frame?.time === time && frame.observe === observe ? frame.src : undefined

  useEffect(() => {
    if (!ref.current) return
    return observe(ref.current, time, (src) => setFrame(src ? { time, observe, src } : undefined))
  }, [observe, time])

  return (
    <button
      ref={ref}
      type="button"
      onClick={onSelect}
      className={`group/thumbnail relative grid shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-surface-sunken hover:border-accent ${fullWidth ? 'aspect-video w-full' : 'h-[42px] w-[74px]'}`}
      title={`Jump to ${clip.name}`}
      aria-label={`Jump to start of ${clip.name}`}
    >
      {src ? (
        <img alt="" src={src} className="absolute inset-0 h-full w-full object-cover transition-opacity group-hover/thumbnail:opacity-60" />
      ) : (
        <Film aria-hidden="true" className="h-4 w-4 text-text-tertiary group-hover/thumbnail:opacity-0" />
      )}
      <Play aria-hidden="true" className="absolute h-4 w-4 fill-current text-accent opacity-0 group-hover/thumbnail:opacity-100 group-focus-visible/thumbnail:opacity-100" />
      <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 font-mono text-[10px] font-medium leading-[15px] text-white">
        {formatClipTimecode(clip.end - clip.start)}
      </span>
    </button>
  )
}

interface ClipRowProps {
  clip: Clip
  index: number
  isSelected: boolean
  grid: boolean
  bulkSelected: boolean | undefined
  onToggleBulk: () => void
  observeThumbnail: ObserveThumbnail
  allTags: string[]
  roster: RosterPlayer[]
  tagLabels: Map<string, string>
  onSelect: () => void
  onRename: (name: string) => void
  onSetLoop: () => void
  onDelete: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onAddTag: (tag: string) => void
  onRemoveTag: (tag: string) => void
  onSetNotes: (notes: string) => void
  isFirst: boolean
  isLast: boolean
}

function ClipRow({
  clip,
  index,
  isSelected,
  grid,
  bulkSelected,
  onToggleBulk,
  observeThumbnail,
  allTags,
  roster,
  tagLabels,
  onSelect,
  onRename,
  onSetLoop,
  onDelete,
  onMoveUp,
  onMoveDown,
  onAddTag,
  onRemoveTag,
  onSetNotes,
  isFirst,
  isLast,
}: ClipRowProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [editName, setEditName] = useState(clip.name)
  const [tagDraft, setTagDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [isEditing])

  const commitRename = () => {
    const trimmed = editName.trim()
    if (trimmed && trimmed !== clip.name) {
      onRename(trimmed)
    } else {
      setEditName(clip.name)
    }
    setIsEditing(false)
  }

  const cancelRename = () => {
    setEditName(clip.name)
    setIsEditing(false)
  }

  const startRename = () => {
    setEditName(clip.name)
    setIsEditing(true)
  }

  const tagSuggestions = useMemo(() => {
    const query = tagDraft.trim().toLowerCase()
    if (!query) return []
    const existing = new Set(clip.tags.map((t) => t.toLowerCase()))
    return allTags.filter((t) => !existing.has(t.toLowerCase()) && t.toLowerCase().startsWith(query)).slice(0, 5)
  }, [tagDraft, allTags, clip.tags])

  const commitTagDraft = () => {
    const trimmed = tagDraft.trim()
    if (trimmed) {
      onAddTag(trimmed)
      setTagDraft('')
    }
  }

  const handleTagInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitTagDraft()
    } else if (e.key === 'Backspace' && tagDraft === '' && clip.tags.length > 0) {
      onRemoveTag(clip.tags[clip.tags.length - 1])
    }
  }

  const notesPreview = clip.notes.length > 140 ? `${clip.notes.slice(0, 140)}…` : clip.notes
  const favorite = clip.tags.some((tag) => tag.toLowerCase() === FAVORITE_TAG.toLowerCase())
  const isGridTile = grid && !isSelected

  function toggleTag(tag: string) {
    if (clip.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
      onRemoveTag(tag)
    } else if (clip.tags.length < MAX_TAGS_PER_CLIP) {
      onAddTag(tag)
    } else {
      toast('info', `A clip can have up to ${MAX_TAGS_PER_CLIP} tags`)
    }
  }

  return (
    <li
      data-review-clip={clip.id}
      className={`min-w-0 scroll-mt-10 rounded-lg border p-2 transition-colors ${grid && isSelected ? 'col-span-full' : ''} ${
        isSelected ? 'border-accent bg-accent-subtle' : 'border-border-subtle bg-surface-elevated hover:border-border'
      }`}
    >
      <div className={`relative flex gap-2 ${isGridTile ? 'flex-col' : 'items-start'}`}>
        {bulkSelected !== undefined && (
          <label className={`flex shrink-0 items-center rounded bg-surface-sunken p-1 ${isGridTile ? 'absolute left-1 top-1 z-10' : ''}`}>
            <input type="checkbox" aria-label={`Select ${clip.name} for bulk editing`} checked={bulkSelected} onChange={onToggleBulk} className="accent-accent" />
          </label>
        )}
        <ClipThumbnail clip={clip} onSelect={onSelect} observe={observeThumbnail} fullWidth={isGridTile} />
        <div className="min-w-0 flex-1">
          <div className="flex h-5 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: clip.color }} aria-hidden="true" />
            {isEditing ? (
              <input
                ref={inputRef}
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename()
                  if (e.key === 'Escape') cancelRename()
                }}
                aria-label={`Rename clip ${index + 1}`}
                className="min-w-0 flex-1 rounded bg-surface-sunken px-1 text-[13px] text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
              />
            ) : (
              <button
                type="button"
                onClick={onSelect}
                onDoubleClick={startRename}
                data-clip-select=""
                aria-current={isSelected || undefined}
                className="min-w-0 truncate rounded text-left text-[13px] font-semibold text-text-primary hover:text-accent"
                title={clip.name}
              >
                {clip.name}
              </button>
            )}
            {!isSelected && clip.notes.length > 0 && (
              <span title={notesPreview} aria-label="Has notes" className="ml-auto shrink-0">
                <StickyNote className="h-3 w-3 text-text-secondary" />
              </span>
            )}
          </div>

          <div className="truncate font-mono text-[10px] tabular-nums leading-[14px] text-text-secondary">
            {formatClipTimecode(clip.start)}&ndash;{formatClipTimecode(clip.end)}
          </div>
          {(!grid || isSelected) && <div className="-ml-1 flex flex-wrap items-center">
            <IconButton
              onClick={() => toggleTag(FAVORITE_TAG)}
              title={favorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-label={`Favorite clip ${index + 1}`}
              aria-pressed={favorite}
              size="sm"
              className={`!h-5 !w-6 ${favorite ? '!text-warning' : ''}`}
            >
              <Star className={`h-3 w-3 ${favorite ? 'fill-current' : ''}`} />
            </IconButton>
            <IconButton
              onClick={onSetLoop}
              title="Set In/Out to this clip's range"
              aria-label={`Set loop to clip ${index + 1}`}
              size="sm"
              className="!h-5 !w-6 hover:!text-accent"
            >
              <Repeat className="h-3 w-3" />
            </IconButton>
            <IconButton
              onClick={startRename}
              title="Rename clip"
              aria-label={`Rename clip ${index + 1}`}
              size="sm"
              className="!h-5 !w-6"
            >
              <Pencil className="h-3 w-3" />
            </IconButton>
            <IconButton
              onClick={onMoveUp}
              disabled={isFirst}
              title="Move up"
              aria-label={`Move clip ${index + 1} up`}
              size="sm"
              className="!h-5 !w-6"
            >
              <ChevronUp className="h-3 w-3" />
            </IconButton>
            <IconButton
              onClick={onMoveDown}
              disabled={isLast}
              title="Move down"
              aria-label={`Move clip ${index + 1} down`}
              size="sm"
              className="!h-5 !w-6"
            >
              <ChevronDown className="h-3 w-3" />
            </IconButton>
            <IconButton
              onClick={onDelete}
              title="Delete clip"
              aria-label={`Delete clip ${index + 1}`}
              size="sm"
              className="!h-5 !w-6 hover:!text-error"
            >
              <Trash2 className="h-3 w-3" />
            </IconButton>
          </div>}
        </div>
      </div>

      {!isSelected && clip.tags.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {clip.tags.map((tag) => <TagChip key={tag} tag={tag} label={tagLabels.get(tag.toLowerCase())} />)}
        </div>
      )}

      {/* Tag/notes editor, only for the selected clip. */}
      {isSelected && (
        <div className="mt-1.5 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Clip classification">
            {CLIP_CLASSIFICATIONS.map((tag) => (
              <TagChip key={tag} tag={tag} active={clip.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())} onClick={() => toggleTag(tag)} />
            ))}
          </div>
          <div className="relative">
            <div className="flex items-center gap-1 flex-wrap px-1.5 py-1 bg-surface-sunken rounded border border-border-subtle focus-within:ring-1 focus-within:ring-accent">
              {clip.tags.map((tag) => (
                <TagChip key={tag} tag={tag} label={tagLabels.get(tag.toLowerCase())} onRemove={() => onRemoveTag(tag)} />
              ))}
              <input
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={handleTagInputKeyDown}
                onBlur={commitTagDraft}
                placeholder={clip.tags.length === 0 ? 'Add tag…' : ''}
                aria-label={`Add tag to clip ${index + 1}`}
                className="flex-1 min-w-[3.5rem] bg-transparent text-xs text-text-primary focus:outline-none placeholder:text-text-tertiary"
              />
            </div>
            {tagSuggestions.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {tagSuggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onAddTag(suggestion)
                      setTagDraft('')
                    }}
                    className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none opacity-80 hover:opacity-100 ${hashTagColorClass(suggestion)}`}
                  >
                    {tagLabels.get(suggestion.toLowerCase()) ?? suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
          <PlayerPicker label="Associate roster players" roster={roster} selected={clip.tags} onToggle={toggleTag} />
          <textarea
            value={clip.notes}
            onChange={(e) => onSetNotes(e.target.value)}
            placeholder="Notes…"
            rows={2}
            aria-label={`Notes for clip ${index + 1}`}
            className="w-full px-2 py-1 bg-surface-sunken text-text-primary text-xs rounded border border-border-subtle focus:outline-none focus:border-accent resize-none placeholder:text-text-tertiary"
          />
        </div>
      )}
    </li>
  )
}

interface ClipPanelProps {
  videoSrc: string
  isOpen: boolean
  active?: boolean
  onToggle: () => void
  onExportClips: (clipIds?: string[]) => void
  onExportReel: (tags: string[], clipIds?: string[], collectionName?: string) => void
}

export default function ClipPanel({ videoSrc, isOpen, active = true, onToggle, onExportClips, onExportReel }: ClipPanelProps) {
  const {
    clips, selectedClipId, addClip, updateClip, removeClip, moveClip, selectClip,
    addClipTag, removeClipTag, setClipNotes,
  } = useClipStore()
  const hasSavedReels = useReelStore((s) => s.reels.length > 0)
  const reviewing = useClipReviewStore((s) => !!s.review && s.review.stoppedAt === undefined)
  const hasVideoDuration = useVideoStore((s) => s.duration > 0)
  const inPoint = useVideoStore((s) => s.inPoint)
  const outPoint = useVideoStore((s) => s.outPoint)
  const seek = useVideoStore((s) => s.seek)
  const setInPoint = useVideoStore((s) => s.setInPoint)
  const setOutPoint = useVideoStore((s) => s.setOutPoint)
  const stickyTags = useClipPrefsStore((s) => s.stickyTags)
  const roster = useCoachingStore((s) => s.roster)
  const collections = useSmartCollectionStore((s) => s.collections)
  const inShortcut = useShortcutKeyLabel('inout.setIn')
  const outShortcut = useShortcutKeyLabel('inout.setOut')
  const addShortcut = useShortcutKeyLabel('clip.add')
  const markShortcut = useShortcutKeyLabel('clip.markMoment')

  const [filter, setFilter] = useState<ClipFilter>(EMPTY_CLIP_FILTER)
  const [collectionId, setCollectionId] = useState<string>()
  const [grid, setGrid] = useState(false)
  const [bulkIds, setBulkIds] = useState<Set<string> | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)
  const observeThumbnail = useMemo(() => createClipThumbnailLoader(videoSrc), [videoSrc])

  const hasInOut = inPoint !== null && outPoint !== null && outPoint > inPoint
  const totalDuration = useMemo(() => clips.reduce((sum, clip) => sum + (clip.end - clip.start), 0), [clips])

  const allTags = useMemo(() => collectAllTags(clips), [clips])
  const tagLabels = useMemo(() => new Map(roster.map((player) => [player.tag.toLowerCase(), playerLabel(player)])), [roster])
  const clipIndices = useMemo(() => new Map(clips.map((clip, index) => [clip.id, index])), [clips])

  const collection = collections.find((entry) => entry.id === collectionId)
  const filteredClips = useMemo(() => filterClips(clips, filter, tagLabels), [clips, filter, tagLabels])
  const selectedIndex = filteredClips.findIndex((clip) => clip.id === selectedClipId)
  const visibleIds = filteredClips.map((clip) => clip.id)
  const selectedBulkIds = visibleIds.filter((id) => bulkIds?.has(id))
  const exportIds = hasClipFilter(filter) ? visibleIds : undefined
  const canBuildReel = hasSavedReels || visibleIds.length > 0

  useEffect(() => {
    if (!isOpen || !active) stopClipReview()
    return stopClipReview
  }, [isOpen, active, videoSrc])

  function changeFilter(next: ClipFilter) {
    stopClipReview()
    setFilter(next)
    setBulkIds((previous) => previous && new Set())
  }

  function chooseCollection(next?: SmartCollection) {
    setCollectionId(next?.id)
    changeFilter(next?.filter ?? EMPTY_CLIP_FILTER)
  }

  const handleAddClip = useCallback(() => {
    if (inPoint === null || outPoint === null) return
    const clip = addClip(inPoint, outPoint, undefined, stickyTags)
    if (clip) {
      setInPoint(null)
      setOutPoint(null)
    }
  }, [inPoint, outPoint, addClip, setInPoint, setOutPoint, stickyTags])

  const handleSelect = useCallback((clip: Clip) => {
    stopClipReview()
    selectClip(clip.id)
    seek(clip.start)
  }, [selectClip, seek])

  const handleSetLoop = useCallback((clip: Clip) => {
    stopClipReview()
    setInPoint(clip.start)
    setOutPoint(clip.end)
  }, [setInPoint, setOutPoint])

  function scrollToClip(id: string, focus = false) {
    const row = Array.from(listRef.current?.children ?? []).find((element) => (element as HTMLElement).dataset.reviewClip === id)
    row?.scrollIntoView?.({ block: 'nearest' })
    if (focus) row?.querySelector<HTMLButtonElement>('[data-clip-select]')?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (active && reviewing && selectedClipId) scrollToClip(selectedClipId)
  }, [active, reviewing, selectedClipId])

  function reviewStep(direction: number, focus = false) {
    const nextIndex = selectedIndex === -1 ? (direction > 0 ? 0 : filteredClips.length - 1) : selectedIndex + direction
    const clip = filteredClips[nextIndex]
    if (!clip) return
    cueReviewClip(clip)
    scrollToClip(clip.id, focus)
  }

  function handleReviewKey(event: React.KeyboardEvent<HTMLUListElement>) {
    if (!active || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      reviewStep(event.key === 'ArrowUp' ? -1 : 1, true)
    }
    if (event.key === 'Enter' && (target === event.currentTarget || target.matches('[data-clip-select]'))) {
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      const clipId = target.closest<HTMLElement>('li')?.dataset.reviewClip ?? visibleIds[selectedIndex < 0 ? 0 : selectedIndex]
      if (clipId) startClipReview([clipId])
    }
    if (event.key === 'Escape' && reviewing) {
      event.preventDefault()
      event.stopPropagation()
      stopClipReview()
    }
  }

  if (!isOpen) {
    return (
      <button
        onClick={onToggle}
        // Offset from LayerPanel's own collapsed toggle (top-1/2) so the two
        // floating buttons don't stack exactly on top of each other when
        // both panels are closed at once.
        className="absolute right-0 top-[38%] -translate-y-1/2 bg-surface-elevated hover:bg-surface-sunken p-2 rounded-l-lg text-text-secondary hover:text-text-primary transition-colors z-20 border border-r-0 border-border-subtle"
        title="Open Clips Panel"
        aria-label="Open clips panel"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>
    )
  }

  return (
    <section aria-label="Clip library" className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-surface-elevated">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Scissors aria-hidden="true" className="h-4 w-4 shrink-0 text-text-secondary" />
          <h3 className="text-sm font-semibold text-text-primary">Clips</h3>
          <span aria-label={`${clips.length} clips`} className="font-mono text-[11px] text-text-secondary">{clips.length}</span>
        </div>
        <div className="flex items-center">
          {clips.length > 0 && (
            <span title="Total clip duration" className="mr-1 font-mono text-[11px] tabular-nums text-text-secondary">
              {formatClipTimecode(totalDuration)}
            </span>
          )}
          <IconButton
            onClick={() => setShowSettings((value) => !value)}
            aria-expanded={showSettings}
            title="Clip settings"
            aria-label="Clip settings"
            size="sm"
            className={showSettings ? '!text-accent' : undefined}
          >
            <Settings2 className="h-4 w-4" />
          </IconButton>
          <IconButton onClick={onToggle} title="Close clips panel" aria-label="Close clips panel" size="sm">
            <ChevronRight className="h-4 w-4" />
          </IconButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-surface-base">
        <CoachingPanel />
        {showSettings && (
          <div className="border-b border-border-subtle bg-surface-elevated">
            <MarkMomentSettings />
            <StickyTagsControl />
          </div>
        )}
        {(clips.length > 0 || collections.length > 0) && (
          <ClipFilters
            filter={filter}
            onFilter={changeFilter}
            collection={collection}
            onCollection={chooseCollection}
            allTags={allTags}
            roster={roster}
            tagLabels={tagLabels}
            filteredCount={filteredClips.length}
            totalCount={clips.length}
          />
        )}
        {clips.length > 0 && (
          <div className="sticky top-0 z-20 flex items-center gap-0.5 border-b border-border-subtle bg-surface-elevated px-2 py-1">
            <Button
              size="sm"
              variant={reviewing ? 'primary' : 'secondary'}
              className="min-w-0 !px-1.5 !text-xs"
              disabled={!reviewing && (visibleIds.length === 0 || !hasVideoDuration)}
              onClick={() => reviewing ? stopClipReview() : startClipReview(visibleIds)}
              title={reviewing ? 'Stop clip review' : 'Play filtered clips in library order'}
            >
              {reviewing ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span className="truncate">{reviewing ? 'Stop review' : 'Play filtered clips'}</span>
            </Button>
            <IconButton type="button" size="sm" aria-label="Previous clip" title="Previous clip (Up in clip list)" aria-keyshortcuts="ArrowUp" disabled={visibleIds.length === 0 || selectedIndex === 0} onClick={() => reviewStep(-1)}>
              <ChevronsLeft className="h-4 w-4" />
            </IconButton>
            <IconButton type="button" size="sm" aria-label="Next clip" title="Next clip (Down in clip list)" aria-keyshortcuts="ArrowDown" disabled={visibleIds.length === 0 || selectedIndex === visibleIds.length - 1} onClick={() => reviewStep(1)}>
              <ChevronsRight className="h-4 w-4" />
            </IconButton>
            <div className="ml-auto flex items-center gap-0.5">
              <IconButton type="button" size="sm" aria-label="Compact list" title="Compact list" aria-pressed={!grid} variant={grid ? 'ghost' : 'active'} onClick={() => setGrid(false)}>
                <List className="h-4 w-4" />
              </IconButton>
              <IconButton type="button" size="sm" aria-label="Thumbnail grid" title="Thumbnail grid" aria-pressed={grid} variant={grid ? 'active' : 'ghost'} onClick={() => setGrid(true)}>
                <LayoutGrid className="h-4 w-4" />
              </IconButton>
              <IconButton type="button" size="sm" aria-label="Bulk edit clips" title="Bulk edit clips" aria-pressed={bulkIds !== null} variant={bulkIds ? 'active' : 'ghost'} onClick={() => setBulkIds((previous) => previous ? null : new Set())}>
                <ListChecks className="h-4 w-4" />
              </IconButton>
            </div>
          </div>
        )}
        {bulkIds && clips.length > 0 && (
          <BulkClipEditor
            selectedIds={selectedBulkIds}
            visibleCount={visibleIds.length}
            onSelectAll={() => setBulkIds(new Set(visibleIds))}
            onClear={() => setBulkIds(new Set())}
          />
        )}
        <p id="clip-review-keys" className="sr-only">Use Up and Down to jump between clips. Press Enter to play a clip and Escape to stop review.</p>
        {clips.length === 0 ? (
          <div className="mx-auto max-w-[15rem] px-3 py-4 text-center">
            <h4 className="mb-1.5 text-xs font-semibold text-text-primary">No clips yet</h4>
            <p className="text-xs leading-relaxed text-text-secondary">
              Set In {inShortcut && <Kbd>{inShortcut}</Kbd>} and Out {outShortcut && <Kbd>{outShortcut}</Kbd>}, then select Add clip.
              {markShortcut && <> Press <Kbd>{markShortcut}</Kbd> to mark a moment around the playhead.</>}
            </p>
          </div>
        ) : filteredClips.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-text-secondary">No clips match your filters.</p>
        ) : (
          <ul
            ref={listRef}
            role="list"
            aria-label="Clips"
            aria-describedby="clip-review-keys"
            aria-keyshortcuts="ArrowUp ArrowDown Enter Escape"
            tabIndex={0}
            onKeyDown={handleReviewKey}
            className={`p-2 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent ${grid ? 'grid grid-cols-[repeat(auto-fill,minmax(126px,1fr))] items-start gap-1.5' : 'space-y-1.5'}`}
          >
            {filteredClips.map((clip) => {
              const index = clipIndices.get(clip.id)!
              return (
                <ClipRow
                  key={clip.id}
                  clip={clip}
                  index={index}
                  isSelected={selectedClipId === clip.id}
                  grid={grid}
                  bulkSelected={bulkIds?.has(clip.id)}
                  onToggleBulk={() => setBulkIds((previous) => {
                    const next = new Set(previous)
                    if (next.has(clip.id)) next.delete(clip.id)
                    else next.add(clip.id)
                    return next
                  })}
                  observeThumbnail={observeThumbnail}
                  allTags={allTags}
                  roster={roster}
                  tagLabels={tagLabels}
                  onSelect={() => handleSelect(clip)}
                  onRename={(name) => updateClip(clip.id, { name })}
                  onSetLoop={() => handleSetLoop(clip)}
                  onDelete={() => removeClip(clip.id)}
                  onMoveUp={() => moveClip(clip.id, index - 1)}
                  onMoveDown={() => moveClip(clip.id, index + 1)}
                  onAddTag={(tag) => addClipTag(clip.id, tag)}
                  onRemoveTag={(tag) => removeClipTag(clip.id, tag)}
                  onSetNotes={(notes) => setClipNotes(clip.id, notes)}
                  isFirst={index === 0}
                  isLast={index === clips.length - 1}
                />
              )
            })}
          </ul>
        )}
      </div>

      <div className="grid shrink-0 grid-cols-2 gap-1.5 border-t border-border-subtle p-2">
        <Button
          onClick={handleAddClip}
          disabled={!hasInOut}
          variant="secondary"
          size="sm"
          className="col-span-2 min-h-7"
          title={hasInOut ? `Add clip from In/Out${addShortcut ? ` (${addShortcut})` : ''}` : 'Set In and Out first'}
          aria-label="Add clip from current in/out points"
        >
          <Plus className="h-3.5 w-3.5" />
          Add clip
        </Button>
        <Button
          onClick={() => {
            stopClipReview()
            onExportClips(exportIds)
          }}
          disabled={visibleIds.length === 0}
          size="sm"
          className="min-h-7"
          title={visibleIds.length === 0 ? 'No matching clips to export' : exportIds ? 'Export filtered clips' : 'Export clips'}
          aria-label="Export clips"
        >
          <Download className="h-3.5 w-3.5" />
          Export clips
        </Button>
        <Button
          onClick={() => {
            stopClipReview()
            onExportReel(
              allTags.filter((tag) => filter.tags.includes(tag.toLowerCase())),
              exportIds,
              collection?.filter === filter ? collection.name : undefined,
            )
          }}
          disabled={!canBuildReel}
          variant="secondary"
          size="sm"
          className="min-h-7"
          title={!canBuildReel ? 'Add at least one clip first' : 'Join clips into one highlight reel'}
          aria-label="Reel builder"
        >
          <Clapperboard className="h-3.5 w-3.5" />
          Reel builder
        </Button>
      </div>
    </section>
  )
}
