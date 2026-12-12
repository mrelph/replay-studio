import { describe, expect, it } from 'vitest'
import { DEFAULT_SHORTCUTS } from '@/stores/shortcutsStore'
import { findTopics, topics } from './topics'

describe('User Guide', () => {
  it('finds words across the body and heading, independent of case and order', () => {
    expect(findTopics('  playhead FOLLOW ').map(t => t.title)).toContain('Timeline and Follow')
    expect(findTopics('microphone')[0].title).toBe('Narration and takes')
    expect(findTopics('offline draft')[0].title).toBe('Save and recover projects')
    expect(findTopics('wide preview')[0].title).toBe('Season library and multi-game reels')
    expect(findTopics('restore backup')[0].title).toBe('Season packages, exports and backup')
    expect(findTopics('coverage zone')[0].title).toBe('Tactical plays and formations')
    expect(findTopics('')).toEqual(topics)
    expect(findTopics('zzzzzz')).toEqual([])
  })

  it('keeps navigation unique and references real shortcuts', () => {
    expect(new Set(topics.map(t => t.title)).size).toBe(topics.length)
    for (const topic of topics) {
      expect(topic.steps.length).toBeGreaterThan(0)
      for (const action of topic.keys) expect(DEFAULT_SHORTCUTS.some(s => s.action === action)).toBe(true)
    }
  })
})
