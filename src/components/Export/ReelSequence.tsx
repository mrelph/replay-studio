import { useEffect, useMemo, useRef, useState } from 'react'
import { Ban, CheckCircle2, ChevronDown, ChevronUp, Film, GripVertical, Loader2, Play, Plus, X, XCircle } from 'lucide-react'
import { createClipThumbnailLoader } from '@/components/Clips/clipThumbnails'
import { Button, IconButton } from '@/components/ui'
import type { ReelClipOutcome } from '@/export/reelRenderer'
import { clipMatchesTags } from '@/export/reelSelection'
import type { Clip } from '@/types/clip'
import { hashTagColorClass } from '@/utils/clipTags'
import { formatTimelineTime } from '@/utils/timelineViewport'

type ObserveThumbnail = ReturnType<typeof createClipThumbnailLoader>
type ClipOutcome = ReelClipOutcome | 'saving-copy'

function ReelThumbnail({ clip, observe }: { clip: Clip; observe: ObserveThumbnail }) {
  const ref = useRef<HTMLSpanElement>(null)
  const time = (clip.start + clip.end) / 2
  const [frame, setFrame] = useState<{ time: number; observe: ObserveThumbnail; src: string }>()
  const src = frame?.time === time && frame.observe === observe ? frame.src : undefined

  useEffect(() => {
    if (!ref.current) return
    return observe(ref.current, time, (src) => setFrame(src ? { time, observe, src } : undefined))
  }, [observe, time])

  return (
    <span ref={ref} className="grid h-11 w-20 shrink-0 place-items-center overflow-hidden rounded border border-border bg-surface-sunken" aria-hidden="true">
      {src ? <img alt="" src={src} draggable={false} className="h-full w-full object-cover" /> : <Film className="h-4 w-4 text-text-tertiary" />}
    </span>
  )
}

function KeptIcon({ outcome }: { outcome: ClipOutcome | undefined }) {
  switch (outcome) {
    case 'saving-copy':
      return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-label="Saving editable copy" />
    case 'exported':
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-label="Saved" />
    case 'failed':
      return <XCircle className="h-4 w-4 shrink-0 text-error" aria-label="Failed" />
    case 'cancelled':
      return <Ban className="h-4 w-4 shrink-0 text-text-tertiary" aria-label="Cancelled" />
    default:
      return null
  }
}

function ClipDetails({ clip, duration }: { clip: Clip; duration: number }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm font-medium text-text-primary" title={clip.name}>{clip.name}</div>
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-text-tertiary">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: clip.color }} aria-hidden="true" />
        <span className="shrink-0 tabular-nums">{formatTimelineTime(duration, 1)}</span>
        {clip.tags.length > 0 && <span className="truncate" title={clip.tags.join(', ')}>· {clip.tags.join(', ')}</span>}
      </div>
    </div>
  )
}

interface ReelSequenceProps {
  clips: Clip[]
  inReel: Clip[]
  missingClipCount: number
  videoSrc: string
  allTags: string[]
  tagKeys: Set<string>
  selectedClipId: string | null
  disabled: boolean
  outcomes: Record<string, ClipOutcome>
  durationFor: (clip: Clip) => number
  onToggleTag: (tag: string) => void
  onClearTags: () => void
  onAdd: (ids: string[]) => void
  onRemove: (id: string) => void
  onMove: (id: string, toIndex: number) => void
  onSelect: (id: string) => void
}

export default function ReelSequence({
  clips, inReel, missingClipCount, videoSrc, allTags, tagKeys, selectedClipId, disabled, outcomes,
  durationFor, onToggleTag, onClearTags, onAdd, onRemove, onMove, onSelect,
}: ReelSequenceProps) {
  const observeThumbnail = useMemo(() => createClipThumbnailLoader(videoSrc), [videoSrc])
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const arrangedIds = new Set(inReel.map((clip) => clip.id))
  const unused = clips.filter((clip) => !arrangedIds.has(clip.id))
  const available = tagKeys.size > 0 ? unused.filter((clip) => clipMatchesTags(clip, tagKeys)) : unused

  const moveClip = (id: string, toIndex: number) => {
    onMove(id, toIndex)
    const clip = inReel.find((clip) => clip.id === id)
    if (clip) setAnnouncement(`${clip.name} is now clip ${toIndex + 1} of ${inReel.length}.`)
  }

  const clearDrag = () => {
    setDragged(null)
    setDropIndex(null)
  }

  return (
    <div className="min-w-0 space-y-5">
      <section aria-labelledby="reel-sequence-heading">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 id="reel-sequence-heading" className="text-sm font-semibold text-text-primary">Reel sequence</h3>
          {inReel.length > 1 && <span className="text-xs text-text-tertiary">Drag or use the arrows to reorder</span>}
        </div>
        <span className="sr-only" aria-live="polite">{announcement}</span>
        {missingClipCount > 0 && (
          <p className="mb-2 text-xs text-warning">{missingClipCount === 1 ? 'One saved clip is' : `${missingClipCount} saved clips are`} missing from this project and will be skipped.</p>
        )}
        {inReel.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong px-3 py-4 text-sm text-text-secondary">
            {clips.length > 0 ? 'Add clips to start the reel.' : 'Mark in and out points and press Shift+C to make a clip.'}
          </p>
        ) : (
          <ol className="max-h-[min(35vh,19rem)] space-y-1.5 overflow-y-auto p-0.5" aria-label="Clips in reel order">
            {inReel.map((clip, index) => (
              <li
                key={clip.id}
                onDragOver={(event) => {
                  if (disabled || !dragged) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setDropIndex(index)
                }}
                onDrop={(event) => {
                  if (disabled || !dragged) return
                  event.preventDefault()
                  if (dragged !== clip.id) moveClip(dragged, index)
                  clearDrag()
                }}
                className={`flex min-w-0 items-center gap-1.5 rounded-lg border py-1.5 pl-1 pr-1.5 ${
                  dropIndex === index && dragged !== clip.id ? 'border-accent bg-accent-subtle' : 'border-border-subtle bg-surface-sunken'
                } ${dragged === clip.id ? 'opacity-50' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className="shrink-0 cursor-grab touch-none px-0.5 text-text-tertiary active:cursor-grabbing"
                  draggable={!disabled}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', clip.id)
                    setDragged(clip.id)
                  }}
                  onDragEnd={clearDrag}
                >
                  <GripVertical className="h-4 w-3.5" />
                </span>
                <span className="w-4 shrink-0 text-center font-mono text-[11px] text-text-tertiary">{index + 1}</span>
                <button
                  type="button"
                  className="group relative shrink-0 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent aria-pressed:ring-1 aria-pressed:ring-accent"
                  onClick={() => onSelect(clip.id)}
                  aria-label={`Preview ${clip.name}`}
                  aria-pressed={selectedClipId === clip.id}
                  title={`Preview ${clip.name}`}
                  disabled={disabled}
                >
                  <ReelThumbnail clip={clip} observe={observeThumbnail} />
                  <span className="absolute inset-0 grid place-items-center rounded bg-black/45 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true">
                    <Play className="h-4 w-4 fill-white text-white" />
                  </span>
                </button>
                <ClipDetails clip={clip} duration={durationFor(clip)} />
                <KeptIcon outcome={outcomes[clip.id]} />
                <div className="flex shrink-0">
                  <IconButton type="button" size="sm" onClick={() => moveClip(clip.id, index - 1)} disabled={disabled || index === 0} aria-label={`Move ${clip.name} up`} title="Move up">
                    <ChevronUp className="h-4 w-4" />
                  </IconButton>
                  <IconButton type="button" size="sm" onClick={() => moveClip(clip.id, index + 1)} disabled={disabled || index === inReel.length - 1} aria-label={`Move ${clip.name} down`} title="Move down">
                    <ChevronDown className="h-4 w-4" />
                  </IconButton>
                  <IconButton type="button" size="sm" onClick={() => onRemove(clip.id)} disabled={disabled} aria-label={`Remove ${clip.name} from reel`} title="Remove from reel">
                    <X className="h-4 w-4" />
                  </IconButton>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {clips.length > 0 && (
        <section aria-labelledby="reel-available-heading" className="border-t border-border-subtle pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 id="reel-available-heading" className="text-sm font-semibold text-text-primary">Available clips</h3>
            {available.length > 1 && <Button type="button" size="sm" variant="secondary" onClick={() => onAdd(available.map((clip) => clip.id))} disabled={disabled}>Add all shown</Button>}
          </div>
          {unused.length > 0 && (allTags.length > 0 || tagKeys.size > 0) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5" aria-label="Filter available clips by tag" role="group">
              {allTags.map((tag) => {
                const active = tagKeys.has(tag.toLowerCase())
                return (
                  <button key={tag} type="button" onClick={() => onToggleTag(tag)} disabled={disabled} aria-pressed={active}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium disabled:opacity-50 ${active ? 'ring-1 ring-accent ' : ''}${hashTagColorClass(tag)}`}>
                    {tag}
                  </button>
                )
              })}
              {tagKeys.size > 0 && <Button type="button" size="sm" variant="ghost" onClick={onClearTags} disabled={disabled}>Clear filters</Button>}
            </div>
          )}
          {available.length === 0 ? (
            <p className="px-1 py-2 text-xs text-text-tertiary">{unused.length === 0 ? 'Every project clip is in this reel.' : 'No available clips match these tags.'}</p>
          ) : (
            <ul className="max-h-36 space-y-1 overflow-y-auto p-0.5" aria-label="Clips available to add">
              {available.map((clip) => (
                <li key={clip.id} className="flex items-center gap-2 rounded-lg border border-border-subtle p-1.5">
                  <ReelThumbnail clip={clip} observe={observeThumbnail} />
                  <ClipDetails clip={clip} duration={durationFor(clip)} />
                  <IconButton type="button" size="sm" onClick={() => onAdd([clip.id])} disabled={disabled} aria-label={`Add ${clip.name} to reel`} title="Add to reel">
                    <Plus className="h-4 w-4" />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
