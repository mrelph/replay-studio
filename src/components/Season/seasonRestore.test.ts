import { readTacticsTemplates, TACTICS_STORAGE } from '@/utils/tactics'
import { TACTICS_STARTERS } from '@/utils/tacticsStarters'
import { describe, expect, it } from 'vitest'
import { journalKey, type DevelopmentJournal } from '@/components/Development/developmentStore'
import { newItem, newStoryboard, SAVED_KEY } from '@/components/Presentation/storyboard'
import type { SeasonGame } from '@/types/season'
import { emptyFilter, gameFromFile, pickKey, restorePicks } from './library'
import { seasonBackup, SEASON_REELS_STORAGE } from './productionToolsModel'
import { parseSeasonBackup, planSeasonRestore, SEASON_SETTINGS_STORAGE, writeSeasonRestore } from './seasonRestore'

const id = 'D:\\Season\\Game.rsproj'
const clip = { id: 'rush', name: 'Rush', start: 3, end: 6, color: '#fff', tags: ['#9 Kell'], notes: '' }
const game: SeasonGame = {
  id, projectPath: id, name: 'Game', teamId: 'team', teamName: 'Hawks', season: '2026', opponent: 'Bears',
  date: '2026-12-01', score: '3–2', videoPath: 'D:\\Season\\Game.mp4', videoUrl: 'local-video://video/protected',
  roster: [{ name: 'Kell', number: '9', tag: '#9 Kell' }], clips: [clip], feedback: [],
}
const key = pickKey({ game, clip })
const playerKey = journalKey(JSON.stringify(['team', '2026']), '#9 Kell')
const journal: DevelopmentJournal = {
  notes: [{ id: 'new-note', date: '2026-12-02', game: 'Game', comments: 'Good rush' }],
  objectives: [{ id: 'carry', title: 'Carry the puck', updates: [{ date: '2026-12-02', status: 'Planned', note: '' }] }],
}

function memoryStorage(values: Record<string, string> = {}) {
  const data = new Map(Object.entries(values))
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) }
}

function fixture() {
  const story = { ...newStoryboard(), name: 'Game film', items: [newItem('play', 'Rush', key)] }
  const storage = memoryStorage({
    [SEASON_SETTINGS_STORAGE]: JSON.stringify({
      details: { [id]: { score: '3–2', opponent: 'Bears' } }, reel: [key],
      collections: [{ name: 'Bears', filter: { ...emptyFilter, gameId: id } }],
    }),
    [SAVED_KEY]: JSON.stringify([story]),
  })
  return seasonBackup([game], [{ name: 'Rushes', keys: [key] }], { [playerKey]: journal }, storage)
}

describe('season backup restore', () => {
  it('restores offline game data, keeps conflicting local entries, and resolves sources after reconnect', () => {
    const backup = parseSeasonBackup(JSON.stringify(fixture()))
    const localKey = JSON.stringify(['/existing.rsproj', 'play'])
    const storage = memoryStorage({ [SEASON_REELS_STORAGE]: JSON.stringify([{ name: 'rushes', keys: [localKey] }]) })
    const settings = { details: { [id]: { score: '4–2' } }, reel: [localKey], collections: [] }
    const plan = planSeasonRestore(backup, { settings, projectIds: ['/existing.rsproj'], savedProfiles: [], journals: {}, storage })
    expect(plan.reconnect).toEqual([id])
    expect(plan.conflicts).toBe(2)
    expect(plan.settings.details[id]).toEqual({ score: '4–2', opponent: 'Bears' })
    expect(plan.settings.reel).toEqual([localKey, key])
    expect(plan.reels).toEqual([{ name: 'rushes', keys: [localKey] }])
    expect(plan.settings.snapshots?.[id]).toMatchObject({ name: 'Game', videoPath: '', videoUrl: '' })
    expect(plan.journals[playerKey]).toEqual(journal)
    writeSeasonRestore(storage, plan.changes)
    expect(JSON.parse(storage.getItem(SAVED_KEY)!)[0].items[0].source).toBe(key)
    const moved = gameFromFile(id, {
      json: JSON.stringify({ name: 'Moved game', version: '1', annotations: [], clips: [clip] }),
      source: '/new/Game.mp4', projectPath: '/new/Game.rsproj',
    })
    expect(restorePicks([moved], plan.settings.reel)).toEqual([{ game: moved, clip }])
  })

  it('rejects malformed nested references and supports backups produced before projectIds', () => {
    const legacy = { ...fixture(), projectIds: undefined }
    expect(parseSeasonBackup(JSON.stringify(legacy)).projectIds).toEqual([id])
    expect(() => parseSeasonBackup(JSON.stringify({ ...legacy, version: 2 }))).toThrow('unsupported')
    expect(() => parseSeasonBackup(JSON.stringify({ ...legacy, reels: [{ name: 'bad', keys: ['hello'] }] }))).toThrow('invalid saved reels')
    expect(() => parseSeasonBackup(JSON.stringify({ ...legacy, developmentJournal: { [playerKey]: { notes: [false], objectives: [] } } }))).toThrow('invalid player notes')
  })

  it('keeps local tactical sequences and restores timed cues, highlights and output from the backup', () => {
    const storage = memoryStorage({ [TACTICS_STORAGE]: JSON.stringify(TACTICS_STARTERS) })
    const backup = seasonBackup([game], [], {}, storage)
    const renamed = { ...TACTICS_STARTERS[0], output: 'actual' }
    storage.setItem(TACTICS_STORAGE, JSON.stringify([renamed]))
    const current = { settings: { details: {}, collections: [], reel: [] }, projectIds: [], savedProfiles: [], journals: {}, storage }
    const plan = planSeasonRestore(parseSeasonBackup(JSON.stringify(backup)), current)
    expect(plan.conflicts).toBe(1)
    writeSeasonRestore(storage, plan.changes)
    expect(readTacticsTemplates(storage)).toEqual([renamed, TACTICS_STARTERS[1]])
    const legacy = parseSeasonBackup(JSON.stringify({ ...backup, sequences: undefined }))
    expect(planSeasonRestore(legacy, current).changes.has(TACTICS_STORAGE)).toBe(false)
    expect(() => parseSeasonBackup(JSON.stringify({ ...backup, sequences: [{play:{}}] }))).toThrow('invalid tactical sequences')
  })

  it('rolls back each completed write if local storage rejects the restore', () => {
    const storage = memoryStorage({ settings: 'previous' })
    const write = storage.setItem
    storage.setItem = (key, value) => {
      if (key === 'draft') throw new Error('Quota exceeded')
      return write(key, value)
    }
    const changes = new Map([['settings', 'changed'], ['reel', 'new data'], ['draft', 'new draft']])
    expect(() => writeSeasonRestore(storage, changes)).toThrow('Could not restore')
    expect(storage.getItem('settings')).toBe('previous')
    expect(storage.getItem('reel')).toBeNull()
  })
})
