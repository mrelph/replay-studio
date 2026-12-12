import { ChevronDown, ChevronUp, Play } from 'lucide-react'
import { IconButton, Select } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { useClipStore } from '@/stores/clipStore'
import { defaultPlayerFeedback, useFeedbackStore } from '@/stores/feedbackStore'
import { feedbackClassification, feedbackTags, type feedbackClipGroups } from '@/export/feedbackPlan'
import { moveInOrder } from '@/export/reelSelection'
import { MAX_CARD_SECONDS, MIN_CARD_SECONDS } from '@/export/reelPlan'
import { FEEDBACK_CLASSIFICATIONS, type FeedbackClassification } from '@/types/feedback'
import type { Clip } from '@/types/clip'
import { MAX_NOTES_LENGTH, MAX_TAGS_PER_CLIP } from '@/utils/clipTags'
import { playerLabel } from '@/utils/rosterImport'
import { formatTimelineTime } from '@/utils/timelineViewport'

type PlayerGroup = ReturnType<typeof feedbackClipGroups>[number]
type Props = {
  group: PlayerGroup
  disabled: boolean
  durationFor: (clip: Clip) => number
  onReview: (clip: Clip) => void
}

const compactInput = 'rounded-md border border-border bg-surface-sunken text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'

export default function FeedbackEditor({ group, disabled, durationFor, onReview }: Props) {
  const { player, candidates, included, teamProfileId } = group
  const draft = group.draft ?? defaultPlayerFeedback(player.tag, teamProfileId)
  const update = useFeedbackStore((s) => s.update)
  const changeTags = useClipStore((s) => s.setClipTags)
  const excluded = new Set(draft.excludedClipIds)
  const overallLength = included.reduce((total, clip) => total + durationFor(clip), 0)
    + (included.length && draft.introCard ? draft.introSeconds : 0)

  const toggleClip = (id: string) => {
    if (excluded.has(id)) excluded.delete(id)
    else excluded.add(id)
    update(player.tag, { excludedClipIds: Array.from(excluded) }, teamProfileId)
  }

  const classify = (clip: Clip, category: FeedbackClassification | '') => {
    const tags = feedbackTags(clip, category)
    if (tags.length > MAX_TAGS_PER_CLIP) {
      toast('info', `Remove a tag from “${clip.name}” before adding a classification.`)
      return
    }
    changeTags(clip.id, tags)
  }

  const move = (clip: Clip, index: number) => {
    update(player.tag, { clipOrder: moveInOrder(candidates.map((item) => item.id), clip.id, index) }, teamProfileId)
  }

  return (
    <section className="min-w-0 space-y-4" aria-label={`Feedback for ${playerLabel(player)}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 className="text-base font-semibold text-text-primary">{playerLabel(player)}</h3>
        <p className="text-xs tabular-nums text-text-secondary">{included.length} of {candidates.length} clips · {formatTimelineTime(overallLength, 1)}</p>
      </div>
      <fieldset className="min-w-0" disabled={disabled}>
        <legend className="sr-only">Player clips</legend>
        <ul className="max-h-[16rem] space-y-1.5 overflow-y-auto pr-1">
          {candidates.map((clip, index) => (
            <li key={clip.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface-sunken px-2 py-1.5">
              <label className="flex min-w-[7rem] flex-1 items-center gap-2">
                <input type="checkbox" checked={!excluded.has(clip.id)} onChange={() => toggleClip(clip.id)} className="size-4 shrink-0 accent-accent" aria-label={`Include ${clip.name}`} />
                <span className="min-w-0">
                  <span className={`block truncate text-sm font-medium ${excluded.has(clip.id) ? 'text-text-secondary' : 'text-text-primary'}`} title={clip.name}>{clip.name}</span>
                  <span className="block text-xs tabular-nums text-text-tertiary">{formatTimelineTime(clip.start, 1)} · {formatTimelineTime(durationFor(clip), 1)} long</span>
                </span>
              </label>
              <Select className="h-8 text-xs" aria-label={`Classification for ${clip.name}`} value={feedbackClassification(clip) ?? ''} onChange={(event) => classify(clip, event.target.value as FeedbackClassification | '')}>
                <option value="">Unclassified</option>
                {FEEDBACK_CLASSIFICATIONS.map((category) => <option key={category} value={category}>{category}</option>)}
              </Select>
              <div className="flex shrink-0">
                <IconButton type="button" size="sm" onClick={() => move(clip, index - 1)} disabled={index === 0} aria-label={`Move ${clip.name} up`} title="Move up"><ChevronUp className="size-4" /></IconButton>
                <IconButton type="button" size="sm" onClick={() => move(clip, index + 1)} disabled={index === candidates.length - 1} aria-label={`Move ${clip.name} down`} title="Move down"><ChevronDown className="size-4" /></IconButton>
                <IconButton type="button" size="sm" onClick={() => onReview(clip)} aria-label={`Review ${clip.name} in the editor`} title="Review in the editor"><Play className="size-4" /></IconButton>
              </div>
            </li>
          ))}
        </ul>
      </fieldset>
      <fieldset disabled={disabled} className="flex flex-wrap items-center gap-2 border-b border-border-subtle pb-3">
        <legend className="sr-only">Player introduction</legend>
        <label className="flex items-center gap-2 text-sm text-text-primary">
          <input type="checkbox" className="size-4 accent-accent" checked={draft.introCard} onChange={(event) => update(player.tag, { introCard: event.target.checked }, teamProfileId)} />
          Player intro card
        </label>
        {draft.introCard && (
          <label className="flex items-center gap-1.5 text-xs text-text-secondary">
            <Select className="h-8 text-xs" value={draft.introSeconds} aria-label="Intro card duration" onChange={(event) => update(player.tag, { introSeconds: Number(event.target.value) }, teamProfileId)}>
              {Array.from(new Set([MIN_CARD_SECONDS, 2, 3, 4, MAX_CARD_SECONDS, draft.introSeconds])).sort((a, b) => a - b)
                .map((seconds) => <option key={seconds} value={seconds}>{seconds}</option>)}
            </Select>
            seconds
          </label>
        )}
      </fieldset>
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={disabled}>
        <legend className="sr-only">Coaching summary</legend>
        <label className="space-y-1 text-sm font-medium text-text-primary">
          <span>Coach comments</span>
          <textarea value={draft.comments} onChange={(event) => update(player.tag, { comments: event.target.value }, teamProfileId)}
            className={`${compactInput} block min-h-20 w-full resize-y p-2 text-sm font-normal`} rows={3} maxLength={MAX_NOTES_LENGTH} />
        </label>
        <label className="space-y-1 text-sm font-medium text-text-primary">
          <span>Objectives</span>
          <textarea value={draft.objectives} onChange={(event) => update(player.tag, { objectives: event.target.value }, teamProfileId)}
            className={`${compactInput} block min-h-20 w-full resize-y p-2 text-sm font-normal`} rows={3} maxLength={MAX_NOTES_LENGTH} />
        </label>
      </fieldset>
    </section>
  )
}
