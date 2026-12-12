import { afterEach, expect, it, vi } from 'vitest'
import { useSmartCollectionStore } from '@/stores/smartCollectionStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import { useFeedbackStore } from '@/stores/feedbackStore'
import { useCoachingStore } from '@/stores/coachingStore'
import { captureCoaching, restoreCoaching, subscribeCoaching } from './projectCoaching'
import { exportProjectToJSON, importProjectFromJSON, serializeProject } from './projectSerializer'

afterEach(() => { restoreCoaching() })

it('marks each coaching edit dirty and reopens an independent project snapshot', () => {
  const dirty = vi.fn()
  const stop = subscribeCoaching(dirty)
  useTeamProfileStore.getState().createProfile()
  expect(dirty).toHaveBeenCalled()
  const id = useTeamProfileStore.getState().active!.id
  dirty.mockClear()
  const player = { name: 'Harper', tag: '#8 Harper', number: '8', position: 'LW' }
  useCoachingStore.getState().mergeRoster([player])
  expect(dirty).toHaveBeenCalled()
  dirty.mockClear()
  useFeedbackStore.getState().update(player.tag, { objectives: 'Look up' }, id)
  expect(dirty).toHaveBeenCalledOnce()
  dirty.mockClear()
  useSmartCollectionStore.getState().saveCollection('Wing', { query: 'Zone', tags: ['entry'], match: 'all' })
  expect(dirty).toHaveBeenCalledOnce()
  stop()
  dirty.mockClear()
  const data = serializeProject([], 'game.mp4')
  captureCoaching(data)
  useFeedbackStore.getState().update(player.tag, { objectives: 'New note' }, id)
  restoreCoaching()
  expect(dirty).not.toHaveBeenCalled()
  expect(useFeedbackStore.getState().feedback).toHaveLength(0)
  expect(useSmartCollectionStore.getState().collections).toHaveLength(0)
  expect(useTeamProfileStore.getState().active).toBeNull()
  const file = importProjectFromJSON(exportProjectToJSON(data))
  restoreCoaching(file)
  expect(file.version).toBe('1.9')
  expect(useFeedbackStore.getState().feedback[0]).toMatchObject({ objectives: 'Look up', teamProfileId: id })
  expect(useCoachingStore.getState().roster).toContainEqual(player)
  expect(useSmartCollectionStore.getState().collections[0].filter.match).toBe('all')
})

it('accepts legacy files and ignores malformed optional coaching fields', () => {
  for (const extra of [{}, { teamProfile: 4, smartCollections: [null, {}], playerFeedback: 'invalid' }]) {
    restoreCoaching(importProjectFromJSON(JSON.stringify({ version: '1.6', annotations: [], ...extra })))
    expect(useTeamProfileStore.getState().active).toBeNull()
    expect(useSmartCollectionStore.getState().collections).toEqual([])
    expect(useFeedbackStore.getState().feedback).toEqual([])
  }
})
