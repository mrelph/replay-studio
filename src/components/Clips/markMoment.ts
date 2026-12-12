import { useVideoStore } from '@/stores/videoStore'
import { useClipStore } from '@/stores/clipStore'
import { useClipPrefsStore } from '@/stores/clipPrefsStore'
import { type CoachingPreset } from '@/stores/coachingStore'
import { toast } from '@/components/ui'
import { MAX_TAGS_PER_CLIP } from '@/utils/clipTags'

function captureMoment(preset?: CoachingPreset, playerTags: string[] = []) {
  // Read time straight off the <video> element rather than the (possibly
  // one tick stale) store value, so the clip lands on the exact moment
  // the key was pressed, including while playing. Doesn't pause or seek.
  const { videoElement: el, currentTime: storeTime, duration: videoDuration } = useVideoStore.getState()
  const t = el?.currentTime ?? storeTime
  const preferences = useClipPrefsStore.getState()
  const { preRoll, postRoll } = preset ?? preferences
  const tags = preset ? [preset.label, ...playerTags, ...preferences.stickyTags] : preferences.stickyTags
  if (!Number.isFinite(t) || !Number.isFinite(videoDuration) || videoDuration <= 0) {
    toast('error', 'Wait for the video to load before marking a clip')
    return
  }
  const start = Math.max(0, t - preRoll)
  const end = Math.min(videoDuration, t + postRoll)
  const clip = useClipStore.getState().addClip(start, end, preset?.label, tags, preset?.color)
  if (!clip) {
    toast('error', 'Clip range is too short')
    return
  }
  toast('success', `${clip.name} marked (−${preRoll}s / +${postRoll}s)`)
  if (new Set(tags.map((tag) => tag.toLowerCase())).size > MAX_TAGS_PER_CLIP) {
    toast('info', 'Some sticky tags could not fit on this clip')
  }
}

export function markMoment() {
  captureMoment()
}

export function markCoachingMoment(preset: CoachingPreset, playerTags: string[]) {
  captureMoment(preset, playerTags)
}
