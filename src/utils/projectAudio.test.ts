import { projectVideoReference } from './recentProjects'
import { expect, it } from 'vitest'
import { importProjectFromJSON } from './projectSerializer'

it('restores the project mix and rejects unsafe levels and bad source durations', () => {
  const audioMix = { game: 0, narration: 0.7, duck: 'low' }
  const project = { annotations: [], version: '1.8', audioMix, sourceDuration: 4200 }
  expect(importProjectFromJSON(JSON.stringify(project))).toMatchObject(project)
  const invalid = importProjectFromJSON(JSON.stringify({ ...project, sourceDuration: -1, audioMix: { ...audioMix, game: 20 } }))
  expect(invalid.audioMix).toBeUndefined()
  expect(invalid.sourceDuration).toBeUndefined()
})

it('keeps sibling videos portable after saving, retaining a full path elsewhere', () => {
  expect(projectVideoReference('/one/project.rsproj', '/one/game.mp4')).toBe('game.mp4')
  expect(projectVideoReference('C:\\one\\project.rsproj', 'C:\\one\\game.mp4')).toBe('game.mp4')
  expect(projectVideoReference('/one/project.rsproj', '/two/game.mp4')).toBe('/two/game.mp4')
})
