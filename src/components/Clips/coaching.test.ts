import { afterEach, describe, expect, it, vi } from 'vitest'
import { useClipPrefsStore } from '@/stores/clipPrefsStore'
import { useClipStore } from '@/stores/clipStore'
import { DEFAULT_COACHING_PRESETS, findCoachingPreset, useCoachingStore, type CoachingPreset } from '@/stores/coachingStore'
import { useShortcutsStore } from '@/stores/shortcutsStore'
import { useVideoStore } from '@/stores/videoStore'
import { markCoachingMoment } from './markMoment'
import { parseRoster } from '@/utils/rosterImport'

vi.mock('@/components/ui', () => ({ toast: vi.fn() }))

afterEach(() => {
  useShortcutsStore.getState().resetToDefaults()
  useCoachingStore.setState({ presets: DEFAULT_COACHING_PRESETS, roster: [] })
  useClipPrefsStore.getState().setStickyTags([])
  useClipStore.getState().setClips([])
  useVideoStore.setState({ videoElement: null, currentTime: 0, duration: 0 })
})

const preset: CoachingPreset = {
  id: 'breakaway',
  label: 'Breakaway',
  color: '#8e2330',
  preRoll: 5,
  postRoll: 2,
  hotkey: 'Shift+J',
}

describe('coaching buttons', () => {
  it('blocks conflicts with both preset and editor bindings, including later editor reassignments', () => {
    expect(useCoachingStore.getState().savePreset({ ...preset, hotkey: 'Shift+B' })).toMatch(/editor shortcut/)
    expect(useCoachingStore.getState().savePreset(preset)).toBeUndefined()
    const { presets } = useCoachingStore.getState()
    expect(findCoachingPreset(presets, { key: 'j', shift: true })).toEqual(preset)
    expect(useCoachingStore.getState().savePreset({ ...preset, id: 'other', label: 'Entry' })).toMatch(/another coaching button/)
    expect(useCoachingStore.getState().savePreset({ ...preset, hotkey: 'X' })).toMatch(/editor shortcut/)

    useShortcutsStore.getState().updateShortcut('clip.markMoment', { key: 'j', shift: true })
    expect(findCoachingPreset(presets, { key: 'j', shift: true })).toBeUndefined()
  })

  it('captures the live frame range and keeps player associations and sticky tags', () => {
    const video = document.createElement('video')
    video.currentTime = 29.5
    useVideoStore.setState({ videoElement: video, currentTime: 18, duration: 30 })
    useClipPrefsStore.getState().setStickyTags(['Playoffs'])
    markCoachingMoment(preset, ['#17 Luca Martin'])
    const { clips, selectedClipId } = useClipStore.getState()
    expect(clips).toHaveLength(1)
    expect(selectedClipId).toBe(clips[0].id)
    expect(clips[0]).toMatchObject({
      name: 'Breakaway',
      start: 24.5,
      end: 30,
      color: '#8e2330',
      tags: ['Breakaway', '#17 Luca Martin', 'Playoffs'],
    })
    expect(video.currentTime).toBe(29.5)
  })
})

describe('roster import', () => {
  it('reads quoted CSV fields, preserves jersey numbers and merges repeat imports', () => {
    const incoming = parseRoster('\ufeffJersey,Name\r\n07,"Perez, Lucia"\r\n19,"Sam ""Ace"" Elliott"')
    expect(incoming).toEqual([
      { number: '07', name: 'Perez, Lucia', tag: '#07 Perez, Lucia' },
      { number: '19', name: 'Sam "Ace" Elliott', tag: '#19 Sam "Ace" Elliott' },
    ])
    expect(useCoachingStore.getState().mergeRoster(incoming)).toBeUndefined()
    expect(useCoachingStore.getState().mergeRoster(incoming)).toBeUndefined()
    expect(useCoachingStore.getState().roster).toEqual(incoming)
  })

  it('keeps long names distinct and their tags within the project tag limit', () => {
    const first = 'Alexandria Margaret Cunningham'
    const second = 'Alexandria Margaret Culpepper'
    const players = parseRoster(`23 ${first}\n23 ${second}\n${first}`)
    expect(players.map(({ name }) => name)).toEqual([first, second, first])
    expect(new Set(players.map(({ tag }) => tag)).size).toBe(3)
    expect(players.every(({ tag }) => tag.length <= 24)).toBe(true)
    expect(parseRoster(`23 ${first}`)[0].tag).toBe(players[0].tag)
  })

  it('rejects a malformed roster as a unit', () => {
    expect(() => parseRoster('Number,Name\n3,Leah Ford\ninvalid,Marie Chen')).toThrow(/row 3/)
    expect(() => parseRoster('Number,Name\n3,"Leah Ford')).toThrow(/closing quote/)
    expect(() => parseRoster('Number,Name\n3,"Leah Ford"extra')).toThrow(/closing quote/)
  })
})
