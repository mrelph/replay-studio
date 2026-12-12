import { afterEach, describe, expect, it } from 'vitest'
import { buildFeedbackPlan, feedbackBaseName, feedbackClassification, feedbackClipGroups, feedbackTags } from './feedbackPlan'
import { defaultPlayerFeedback, parsePlayerFeedback, useFeedbackStore } from '@/stores/feedbackStore'
import type { Clip, VideoProbe } from '@/types/clip'

const alex = { number: '8', name: 'Alex Park', tag: '#8 Alex Park' }
const parker = { number: '21', name: 'Parker Lee', tag: '#21 Parker Lee' }
const probe: VideoProbe = { width: 1280, height: 720, fps: 30, duration: 20, hasAudio: false }
const clip = (id: string, tags: string[]): Clip => ({ id, name: `Clip ${id}`, start: 2, end: 4, color: '#0055cc', tags, notes: 'private shared note' })

afterEach(() => useFeedbackStore.getState().load([]))

describe('player feedback planning', () => {
  it('groups shared clips independently, keeps saved order, and appends newly tagged clips', () => {
    const clips = [clip('a', [alex.tag.toLowerCase()]), clip('b', [alex.tag, parker.tag]), clip('c', ['Alex'])]
    const draft = { ...defaultPlayerFeedback(alex.tag), clipOrder: ['missing', 'b'], excludedClipIds: ['b'] }
    const groups = feedbackClipGroups([alex, parker], clips, [draft])
    expect(groups.map(({ candidates }) => candidates.map(({ id }) => id))).toEqual([['b', 'a'], ['b']])
    expect(groups.map(({ included }) => included.map(({ id }) => id))).toEqual([['a'], ['b']])
  })

  it('keeps comments isolated between team profiles and preserves serialized curation', () => {
    const store = useFeedbackStore.getState()
    store.update(alex.tag, { comments: 'Personal only' })
    store.update(alex.tag.toLowerCase(), { comments: 'Team A only' }, 'a')
    store.update(alex.tag, { objectives: 'Team B only', clipOrder: ['a', 'a', 'b'] }, 'b')
    store.update(alex.tag, { excludedClipIds: ['a'] }, 'a')
    const saved = JSON.stringify(useFeedbackStore.getState().feedback)
    store.load(JSON.parse(saved))
    const feedback = useFeedbackStore.getState().feedback
    const clips = [clip('a', [alex.tag]), clip('b', [alex.tag])]
    const groups = [undefined, 'a', 'b'].map((team) => feedbackClipGroups([alex], clips, feedback, team)[0])
    expect(groups.map(({ draft }) => draft?.comments)).toEqual(['Personal only', 'Team A only', ''])
    expect(groups[2].draft).toMatchObject({ objectives: 'Team B only', clipOrder: ['a', 'b'] })
    expect(groups[1].included.map(({ id }) => id)).toEqual(['b'])
    expect(parsePlayerFeedback([{ playerTag: alex.tag, teamProfileId: 1 }])).toEqual([])
  })

  it('adds one individualized introduction and places captures inside the corresponding marked-up clips', () => {
    const first = clip('A', [alex.tag, 'pOSITIVE'])
    const second = { ...clip('B', ['Improvement']), start: 10, end: 11 }
    const recorded = { id: 'voice', startTime: 2.5, duration: 1, frozen: true, mime: 'audio/webm' }
    const draft = defaultPlayerFeedback(alex.tag)
    const { plan, summaryClips } = buildFeedbackPlan(alex, [first, second], draft, probe, [], [], [recorded])
    expect(plan.parts.map(({ kind, frameCount }) => [kind, frameCount])).toEqual([['card', 60], ['clip', 90], ['clip', 30]])
    expect(plan.parts[0]).toMatchObject({ title: { name: '#8 Alex Park', eyebrow: 'Player Feedback' } })
    expect(plan.chapters).toEqual([
      { title: 'Player introduction', startFrame: 0, frameCount: 60 },
      { title: 'Positive · Clip A', startFrame: 60, frameCount: 90 },
      { title: 'Improvement · Clip B', startFrame: 150, frameCount: 30 },
    ])
    expect(plan.duration).toBe(6)
    expect(summaryClips.map(({ captureTime }) => Math.round(captureTime * 30))).toEqual([105, 165])
    expect(summaryClips[0]).not.toHaveProperty('notes')
    expect(feedbackClassification(first)).toBe('Positive')
    expect(feedbackTags(first, 'Teaching')).toEqual([alex.tag, 'Teaching'])
    expect(feedbackTags(first, '')).toEqual([alex.tag])

    const withoutIntro = buildFeedbackPlan(alex, [first], { ...draft, introCard: false }, probe, [], [], [])
    expect(withoutIntro.plan.chapters).toEqual([{ title: 'Positive · Clip A', startFrame: 0, frameCount: 60 }])
    expect(withoutIntro.plan.duration).toBe(2)
    expect(feedbackBaseName({ ...alex, name: 'Alex / Park.' }, 2)).toBe('02 - #8 Alex  Park')
  })
})
