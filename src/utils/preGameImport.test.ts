import { describe, expect, it, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { useClipStore } from '@/stores/clipStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import { usePreGameStore } from '@/stores/preGameStore'
import { useGraphicsStore } from '@/stores/graphicsStore'
import { applyPreGame, sourceKey } from './preGameImport'
import { parsePreGameSnapshot, readPreGameLink } from './preGameSnapshot'
import { captureCoaching, restoreCoaching } from './projectCoaching'
import { importProjectFromJSON } from './projectSerializer'
import { gameFromFile } from '@/components/Season/library'

const fixture = JSON.parse(readFileSync('scripts/fixtures/pregame.json','utf8'))
const game = parsePreGameSnapshot(fixture)
const link = {game, anchors:game.media[0].anchors, mediaId:game.media[0].id, before:8, after:4}
const keys = new Set(game.plays.map(p => sourceKey(game,p)))
afterEach(() => {
  restoreCoaching()
  useGraphicsStore.getState().load()
  useClipStore.getState().setClips([])
})

describe('PreGame handoff', () => {
  it('retains only game data and rejects unknown versions, malformed IDs and duplicate records', () => {
    const snapshot = parsePreGameSnapshot({...fixture, password:'secret', roster:[{...fixture.roster[0],address:'secret'}]})
    expect(JSON.stringify(snapshot)).not.toContain('secret')
    for (const change of [{version:2},{gameId:'../images'},{plays:[...fixture.plays,fixture.plays[0]]},{roster:[{}]}]) {
      expect(() => parsePreGameSnapshot({...fixture,...change})).toThrow()
    }
    expect(readPreGameLink({...link,mediaId:'missing'})).toBeUndefined()
    expect(readPreGameLink({...link,anchors:[{period:1,mediaTimeMs:-1}]})).toBeUndefined()
  })
  it('keeps existing clips, edits, stable player tags, lineup slots and game metadata through project reload', () => {
    const manual = useClipStore.getState().addClip(0,1,'Manual')
    expect(applyPreGame(link,35,keys,true)).toHaveLength(6)
    const profile = useTeamProfileStore.getState().active!
    expect(profile.forwardLines[0].players).toEqual(['',profile.roster[0].tag,''])
    expect(useClipStore.getState().clips[0]).toEqual(manual)
    const added = useClipStore.getState().clips[1]
    useClipStore.getState().updateClip(added.id,{name:'Preserve edit'})
    const project = importProjectFromJSON(JSON.stringify({version:'1.9',annotations:[],clips:useClipStore.getState().clips}))
    captureCoaching(project)
    const json = JSON.stringify(project)
    restoreCoaching()
    expect(usePreGameStore.getState().link).toBeUndefined()
    restoreCoaching(importProjectFromJSON(json))
    expect(usePreGameStore.getState().link).toEqual(link)
    const season = gameFromFile('local',{json,source:'game.mp4'})
    expect(season).toMatchObject({date:game.date,score:game.score,teamName:game.teamName})
    const renamed = {...game,roster:game.roster.map(p => ({...p, name:'New name',number:'45'}))}
    expect(applyPreGame({...link,game:renamed},35,keys,true)).toEqual([])
    expect(useTeamProfileStore.getState().active!.roster[0].tag).toEqual(profile.roster[0].tag)
    expect(useClipStore.getState().clips[1].name).toEqual('Preserve edit')
  })
  it('leaves the project unchanged if any chosen cut cannot be aligned', () => {
    expect(() => applyPreGame({...link,mediaId:null},35,keys,true)).toThrow()
    expect(useClipStore.getState().clips).toEqual([])
    expect(useTeamProfileStore.getState().active).toBeNull()
    expect(usePreGameStore.getState().link).toBeUndefined()
  })
})
