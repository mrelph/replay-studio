import { FEEDBACK_CLASSIFICATIONS, type FeedbackClassification, type FeedbackSummaryClip } from '@/types/feedback'
import type { Clip, VideoProbe } from '@/types/clip'
import type { VoiceClip } from '@/types/voice'
import type { PlayerFeedback } from '@/stores/feedbackStore'
import { playerLabel, type RosterPlayer } from '@/utils/rosterImport'
import { formatTimelineTime } from '@/utils/timelineViewport'
import { orderLabel, sanitizeFilenameComponent } from './clipFilename'
import { buildReelPlan, clampCardSeconds, type ReelPlan } from './reelPlan'
import { exportSpeedSteps, type FreezeAnnotationLike } from './outputTimeline'
import { syncOrder } from './reelSelection'
import type { SpeedRegionLike } from './speedMap'
import { alignVoiceToCarriers, withVoiceFreezes } from './voiceMix'

export function feedbackClipGroups(roster: RosterPlayer[], clips: Clip[], feedback: PlayerFeedback[], teamProfileId?: string) {
  const playerKeys = new Set(roster.map((player) => player.tag.toLowerCase()))
  const byPlayer = new Map<string, Clip[]>()
  for (const clip of clips) {
    const tagged = new Set(clip.tags.map((tag) => tag.toLowerCase()))
    for (const key of tagged) {
      if (!playerKeys.has(key)) continue
      const group = byPlayer.get(key)
      if (group) group.push(clip)
      else byPlayer.set(key, [clip])
    }
  }

  const settings = new Map(feedback.filter((entry) => entry.teamProfileId === teamProfileId)
    .map((entry) => [entry.playerTag.toLowerCase(), entry]))
  return roster.flatMap((player) => {
    const key = player.tag.toLowerCase()
    const matches = byPlayer.get(key)
    if (!matches?.length) return []
    const draft = settings.get(key)
    const order = syncOrder(draft?.clipOrder ?? [], matches)
    const byId = new Map(matches.map((clip) => [clip.id, clip]))
    const candidates = order.map((id) => byId.get(id)!)
    const excluded = new Set(draft?.excludedClipIds)
    return [{ player, key, candidates, included: candidates.filter((clip) => !excluded.has(clip.id)), draft, teamProfileId }]
  })
}

function isClassificationTag(tag: string) {
  return FEEDBACK_CLASSIFICATIONS.some((kind) => kind.toLowerCase() === tag.toLowerCase())
}

export function feedbackClassification(clip: Clip): FeedbackClassification | null {
  return FEEDBACK_CLASSIFICATIONS.find((kind) => clip.tags.some((tag) => tag.toLowerCase() === kind.toLowerCase())) ?? null
}

export function feedbackTags(clip: Clip, classification: FeedbackClassification | ''): string[] {
  const otherTags = clip.tags.filter((tag) => !isClassificationTag(tag))
  return classification ? [...otherTags, classification] : otherTags
}

export function feedbackBaseName(player: RosterPlayer, number: number) {
  // Width is in bytes on common filesystems. Up to 60 Unicode code points, including the player number.
  const safeName = Array.from(sanitizeFilenameComponent(playerLabel(player))).slice(0, 52).join('').replace(/[. ]+$/, '')
  return `${orderLabel(number)} - ${safeName || 'Player'}`
}

export function buildFeedbackPlan(
  player: RosterPlayer,
  clips: Clip[],
  draft: PlayerFeedback,
  probe: VideoProbe,
  annotations: (FreezeAnnotationLike & { toolType?: string })[],
  speedRegions: SpeedRegionLike[],
  voiceClips: VoiceClip[],
): { plan: ReelPlan; summaryClips: FeedbackSummaryClip[] } {
  const { fps } = probe
  const aligned = alignVoiceToCarriers(annotations, voiceClips, fps)
  const plan = buildReelPlan(clips, withVoiceFreezes(annotations, aligned, fps), fps, {
    titleCards: false,
    cardSeconds: draft.introSeconds,
  }, exportSpeedSteps(speedRegions, probe), fps)

  const introDuration = clampCardSeconds(draft.introSeconds)
  const introFrames = draft.introCard ? Math.max(1, Math.round(introDuration * fps)) : 0
  const summaryClips = plan.parts.map<FeedbackSummaryClip>((part, index) => {
    const { clip } = part
    const captureFrame = plan.chapters[index].startFrame + introFrames + Math.floor(part.frameCount / 2)
    return {
      name: clip.name.slice(0, 2000),
      sourceRange: `${formatTimelineTime(clip.start, 1)} – ${formatTimelineTime(clip.end, 1)}`,
      classification: feedbackClassification(clip),
      // Seek just before the intended frame so timebase rounding cannot skip it.
      captureTime: Math.max(0, (captureFrame - 0.25) / fps),
    }
  })

  plan.chapters.forEach((chapter, index) => {
    const category = summaryClips[index].classification
    if (category) chapter.title = `${category} · ${chapter.title}`
  })

  if (!introFrames) return { plan, summaryClips }
  plan.parts.unshift({
    kind: 'card', clip: clips[0], number: 1, frameCount: introFrames,
    segments: [{ kind: 'hold', srcTime: clips[0].start, duration: introFrames / fps }],
    title: { name: playerLabel(player), eyebrow: 'Player Feedback', tags: [] },
  })
  for (const chapter of plan.chapters) chapter.startFrame += introFrames
  plan.chapters.unshift({ title: 'Player introduction', startFrame: 0, frameCount: introFrames })
  plan.frameCount += introFrames
  plan.duration = plan.frameCount / fps
  return { plan, summaryClips }
}
