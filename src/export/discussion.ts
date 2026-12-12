/** Pause on the last frame of the discussion slide, before the next chapter's audio. */
export function discussionBoundary(starts: number[], previous: number, now: number, pauses: boolean[]) {
  return starts.findIndex((t,i) => i > 0 && pauses[i-1] && previous < t-1/30 && now >= t-1/30)
}
