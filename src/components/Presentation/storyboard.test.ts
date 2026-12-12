import { beforeEach, describe, expect, it } from 'vitest'
import { pickKey } from '@/components/Season/library'
import type { SeasonGame, SeasonPick } from '@/types/season'
import { itemSeconds, makeProductionPlan, moveItem, newItem, newStoryboard, readSaved, sourceIndex, writeSaved } from './storyboard'

function clip(gameName: string, start = 0, end = 4.5): SeasonPick {
  const id = '/projects/' + gameName
  const clip = { id: 'play-1', name: 'Breakout', start, end, color: '#38ffff', tags: [], notes: '' }
  const game: SeasonGame = {
    id, projectPath: id, name: gameName, teamId: '', teamName: 'West', season: '', opponent: gameName,
    date: '', score: '', videoPath: id + '.mp4', videoUrl: 'local-video://video/' + encodeURIComponent(id + '.mp4'),
    clips: [clip], roster: [], feedback: [],
  }
  return { game, clip }
}

describe('coaching storyboards', () => {
  beforeEach(() => localStorage.clear())

  it('moves slides by id while preserving identity and insertion order', () => {
    const items = [newItem('opening'), newItem('diagram'), newItem('discussion')]
    expect(moveItem(items, items[0].id, 2)).toEqual([items[1], items[2], items[0]])
    expect(moveItem(items, items[2].id, 0)).toEqual([items[2], items[0], items[1]])
    expect(moveItem(items, items[2].id, 3)).toBe(items)
  })

  it('reopens a named, multi-game presentation and preserves its production plan', () => {
    const left = clip('Hawks', 1, 4.5)
    const right = clip('Blades', 2, 8)
    const story = newStoryboard()
    story.name = 'Exits under pressure'
    story.items.push(
      newItem('play', '', pickKey(right)),
      newItem('diagram', 'High support'),
      newItem('comparison', 'Read the weak side', pickKey(left), pickKey(right)),
      newItem('discussion', 'Where is the outlet?'),
    )
    writeSaved([story])
    const [reopened] = readSaved()
    const sources = sourceIndex([left.game, right.game])
    expect(reopened).toEqual(story)
    expect(itemSeconds(reopened.items[3], sources)).toBe(3.5)
    const plan = makeProductionPlan(reopened, sources)
    expect(plan.title).toBe(story.name)
    expect(plan.slides.map(slide => slide.kind)).toEqual(['card', 'play', 'card', 'comparison', 'card'])
    expect(plan.slides[1]).toMatchObject({ title: 'Breakout', pick: right })
    expect(plan.slides[3]).toMatchObject({ left, right, pauseAfter: false })
    expect(plan.slides[4]).toMatchObject({ pauseAfter: true, seconds: 8 })
  })

  it('keeps missing source references available to repair and blocks an incomplete production', () => {
    const left = clip('Hawks')
    const right = clip('Blades')
    const story = newStoryboard()
    story.name = 'Comparisons'
    story.items.push(newItem('comparison', 'First pass', pickKey(left), pickKey(right)))
    writeSaved([story])
    const [reopened] = readSaved()
    const sources = sourceIndex([left.game])
    expect(reopened.items[1]).toMatchObject({ right: pickKey(right) })
    expect(() => makeProductionPlan(reopened, sources)).toThrow('Choose two different available clips')
    reopened.items[1] = newItem('play', 'Outlet', pickKey(right))
    expect(() => makeProductionPlan(reopened, sources)).toThrow('Locate the video')
  })
})
