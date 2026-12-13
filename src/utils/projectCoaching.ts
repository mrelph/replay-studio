import { usePreGameStore } from '@/stores/preGameStore'
import { useSmartCollectionStore } from '@/stores/smartCollectionStore'
import { useFeedbackStore } from '@/stores/feedbackStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import type { ProjectData } from './projectSerializer'

/** Full projects and drafts include private notes. Editable clip exports deliberately omit them. */
export function captureCoaching(project: ProjectData) {
  const { active } = useTeamProfileStore.getState()
  const { feedback } = useFeedbackStore.getState()
  const { collections } = useSmartCollectionStore.getState()
  if (active || feedback.length || collections.length) project.version = '1.9'
  const { link } = usePreGameStore.getState()
  if (link) project.preGame = link
  if (active) project.teamProfile = active
  if (feedback.length) project.playerFeedback = feedback
  if (collections.length) project.smartCollections = collections
}

export function restoreCoaching(project?: ProjectData) {
  usePreGameStore.setState({ link: project?.preGame })
  useTeamProfileStore.getState().loadProjectProfile(project?.teamProfile)
  useFeedbackStore.getState().load(project?.playerFeedback)
  useSmartCollectionStore.getState().setCollections(project?.smartCollections)
}

export function subscribeCoaching(edited: () => void) {
  const off = [
    usePreGameStore.subscribe(edited),
    useTeamProfileStore.subscribe((a, b) => { if (a.active !== b.active) edited() }),
    useFeedbackStore.subscribe((a, b) => { if (a.feedback !== b.feedback) edited() }),
    useSmartCollectionStore.subscribe((a, b) => { if (a.collections !== b.collections) edited() }),
  ]
  return () => off.forEach(unsubscribe => unsubscribe())
}
