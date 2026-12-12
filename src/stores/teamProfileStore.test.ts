import { afterEach, describe, expect, it } from 'vitest'
import type { fabric } from 'fabric'
import { DEFAULT_COACHING_PRESETS, useCoachingStore } from './coachingStore'
import { useDrawingStore } from './drawingStore'
import { useGraphicsStore } from './graphicsStore'
import { readTeamProfile, useTeamProfileStore } from './teamProfileStore'
import { useTitleTemplateStore } from './titleTemplateStore'
import { useToolStore } from './toolStore'
import { DEFAULT_TEAM_COLORS } from '@/utils/graphicsPresets'
import { parseRoster } from '@/utils/rosterImport'
import { emptyTitle } from '@/utils/titleGraphics'

const teams = useTeamProfileStore.getState
const coaching = useCoachingStore.getState
const templates = useTitleTemplateStore.getState
const title = { ...emptyTitle('lower-third'), text: 'Game review' }

function addTeam(name: string) {
  teams().createProfile()
  const team = teams().active!
  expect(teams().updateDetails({
    ...team, name, season: '2026–27', opponent: 'Away team', graphics: { ...team.graphics, primary: '#880000' },
  })).toBeUndefined()
  return teams().active!.id
}

afterEach(() => {
  teams().loadProjectProfile()
  useTeamProfileStore.setState({ savedProfiles: [] })
  useGraphicsStore.getState().load()
  useCoachingStore.setState({ presets: DEFAULT_COACHING_PRESETS, roster: [] })
  useTitleTemplateStore.setState({ templates: [] })
  useToolStore.setState({ teamColors: DEFAULT_TEAM_COLORS })
  useDrawingStore.setState({ canvas: null, undoStack: [], redoStack: [] })
  localStorage.clear()
})

describe('team profiles', () => {
  it('scopes coaching, title templates and toolbar colors without overwriting personal defaults', () => {
    coaching().mergeRoster(parseRoster('21 Personal Player'))
    coaching().savePreset({ id: 'personal', label: 'Personal button', color: '#445566', preRoll: 2, postRoll: 2 })
    templates().saveTemplate('personal', 'Personal title', title)
    useToolStore.getState().setTeamColor(0, '#aabbcc')
    useGraphicsStore.getState().load()

    const homeId = addTeam('Home team')
    coaching().mergeRoster(parseRoster('Number,Name,Position\n7,Marie Chen,Center'))
    coaching().savePreset({ id: 'home', label: 'Home button', color: '#112233', preRoll: 2, postRoll: 2 })
    templates().saveTemplate('home', 'Home title', title)
    expect(teams().saveProfile()).toBeUndefined()
    expect(useGraphicsStore.getState().kit).toMatchObject({ team: 'Home team', primary: '#880000' })
    expect(useToolStore.getState().teamColors[0]).toBe('#880000')

    const otherId = addTeam('Other team')
    expect(coaching().roster).toEqual([])
    expect(coaching().presets).toEqual(DEFAULT_COACHING_PRESETS)
    expect(templates().templates).toEqual([])
    coaching().mergeRoster(parseRoster('12 Away Player'))
    expect(teams().saveProfile()).toBeUndefined()

    teams().selectSavedProfile(homeId)
    expect(coaching().roster.find(({ name }) => name === 'Marie Chen')).toMatchObject({ number: '7', name: 'Marie Chen', position: 'Center' })
    expect(coaching().presets.some(({ id }) => id === 'home')).toBe(true)
    expect(templates().templates.some(({ id }) => id === 'home')).toBe(true)
    teams().selectSavedProfile(otherId)
    expect(coaching().roster.map(({ name }) => name)).toEqual(['Away Player'])

    expect(JSON.parse(localStorage.getItem('replay-studio-coaching')!).state.roster).toEqual(parseRoster('21 Personal Player'))
    expect(JSON.parse(localStorage.getItem('replay-studio-title-templates')!).state.templates.map(({ id }: { id: string }) => id)).toEqual(['personal'])
    expect(JSON.parse(localStorage.getItem('replay-studio-team-graphics')!).state.teamColors[0]).toBe('#AABBCC')
    teams().loadProjectProfile()
    useGraphicsStore.getState().load()
    expect(coaching().roster.map(({ name }) => name)).toEqual(['Personal Player'])
    expect(coaching().presets.some(({ id }) => id === 'personal')).toBe(true)
    expect(templates().templates.map(({ id }) => id)).toEqual(['personal'])
    expect(useToolStore.getState().teamColors[0]).toBe('#AABBCC')
  })

  it('keeps project edits separate from the saved library and round-trips roster and lines', () => {
    const teamId = addTeam('Home team')
    coaching().mergeRoster(parseRoster('Number,Name,Position\n7,Marie Chen,Center\n12,Luca Martin,Defense'))
    const [marie, luca] = coaching().roster
    teams().addGroup('forwardLines')
    teams().addGroup('defensivePairs')
    const { forwardLines: [line], defensivePairs: [pair] } = teams().active!
    teams().assignPlayer('forwardLines', line.id, 1, marie.tag)
    teams().assignPlayer('forwardLines', line.id, 0, marie.tag)
    teams().assignPlayer('defensivePairs', pair.id, 0, luca.tag)
    expect(teams().saveProfile()).toBeUndefined()

    coaching().savePlayer({ number: '17', name: 'Marie Chen', position: 'Forward' }, marie.tag)
    expect(coaching().mergeRoster(parseRoster('17,Marie Chen,Center'))).toBeUndefined()
    expect(coaching().roster[0]).toEqual({ tag: marie.tag, number: '17', name: 'Marie Chen', position: 'Center' })
    expect(coaching().roster).toHaveLength(2)
    const portable = readTeamProfile(JSON.parse(JSON.stringify(teams().active)))!
    teams().loadProjectProfile()
    teams().loadProjectProfile(portable)
    expect(teams().active).toMatchObject({
      id: teamId, season: '2026–27', opponent: 'Away team',
      forwardLines: [{ players: ['', marie.tag, ''] }],
      defensivePairs: [{ players: [luca.tag, ''] }],
    })
    coaching().removePlayer(marie.tag)
    expect(teams().active?.forwardLines[0].players).toEqual(['', '', ''])
    teams().selectSavedProfile(teamId)
    expect(teams().active?.roster[0].number).toBe('7')
    expect(teams().active?.forwardLines[0].players[1]).toBe(marie.tag)
  })

  it('keeps the current team kit when undo crosses a profile change', () => {
    const canvas = {
      toJSON: () => ({ objects: [] }),
      getObjects: () => [],
      discardActiveObject: () => undefined,
      requestRenderAll: () => undefined,
      loadFromJSON: (_json: unknown, finished: () => void) => finished(),
    } as unknown as fabric.Canvas
    useDrawingStore.setState({ canvas })
    addTeam('Previous team')
    useDrawingStore.getState().saveState()
    addTeam('Current team')
    const current = useGraphicsStore.getState().kit
    useDrawingStore.getState().saveState()
    useGraphicsStore.getState().load({ ...current, style: 'minimal' })
    useDrawingStore.getState().undo()
    expect(useGraphicsStore.getState().kit).toBe(current)
    useDrawingStore.getState().undo()
    expect(useGraphicsStore.getState().kit).toBe(current)
  })
})
