import { describe, expect, it } from 'vitest'
import { loadGameDaySnapshot } from './preGameDay'

const team = { id: 'home', name: 'Falcons' }
const base = '/api/mcp/v1/games/game'
const fact = { id:'start', kind:'fact', serverSeq:'9007199254740993', gameId:'game', period:1,
  clockRemainingMs:900000, eventType:'shift_start', participants:[{ playerId:'skater' }], payload:{} }
const responses: Record<string,unknown> = {
  [base]: {id:'game', teamId:'home', opponent:'Wolves', status:'final', gameDate:'2026-12-03'},
  [base + '/roster']: {gameId:'game', rows:[{playerId:'skater',name:'Avery',jerseyNumber:17,position:'C'}]},
  [base + '/lines']: {gameId:'game',units:[{id:'one',unitType:'forward_line',slots:[{playerId:'skater',slot:'C'}]}]},
  [base + '/box-score']: {state:'final', header:{score:{for:1,against:0}}},
  [base + '/events?limit=500&after=0']: {events:[fact, {...fact,id:'voided',serverSeq:'9007199254740994',eventType:'goal'}],
    nextCursor:'9007199254740994', hasMore:true, restartEpoch:0},
  [base + '/events?limit=500&after=9007199254740994']: {events:[
    {...fact, id:'void', serverSeq:'9007199254740995',kind:'void',voidsEventId:'voided'},
    {...fact, id:'note', serverSeq:'9007199254740996',eventType:'other',payload:{label:'Forecheck',note:'Close the gap'}},
    {...fact, id:'end', serverSeq:'9007199254740997',eventType:'shift_end',clockRemainingMs:860000},
  ],nextCursor:'9007199254740997',hasMore:false,restartEpoch:0},
}

describe('Game Day import for servers without Review Studio export', () => {
  it('uses the exact cursor across pages, applies voids, pairs shifts and keeps notes', async () => {
    const game = await loadGameDaySnapshot(team,'game', async path => responses[path])
    expect(game).toMatchObject({
      score:'1–0',gameDayOnly:true,roster:[{id:'skater',number:'17'}],
      lines:[{players:[null,'skater',null]}],
      plays:[{id:'start',kind:'shift',endClockRemainingMs:860000},{id:'note',note:'Close the gap'}],
    })
  })
  it('rejects changes of team, game, epoch and a stalled cursor', async () => {
    for (const [key,patch] of [
      [base,{teamId:'away'}],[base+'/roster',{gameId:'other'}],
      [base+'/events?limit=500&after=9007199254740994',{restartEpoch:1}],
      [base+'/events?limit=500&after=0',{nextCursor:'0'}],
    ] as const) {
      await expect(loadGameDaySnapshot(team,'game',async path => path === key ?
        {...responses[path] as object,...patch} : responses[path])).rejects.toThrow()
    }
  })
})
