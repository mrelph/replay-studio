import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { PreGameSnapshot } from '@/types/preGame'
import type { PreGameConnectionApi, PreGameConnectionState } from '@/types/preGameConnection'
import Connection from './Connection'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const team = { id: 'team', name: 'Home Team' }
const game: PreGameSnapshot = {
  version: 1, gameId: 'game', teamId: team.id, teamName: team.name, opponent: 'Visitors', date: '2026-12-12',
  season: '', score: '', roster: [], lines: [], plays: [], media: [],
}
const signedOut: PreGameConnectionState = { status: 'signed-out', teams: [], selectedTeamId: null }
const ready: PreGameConnectionState = { status: 'ready', teams: [team], selectedTeamId: team.id }

function bridge() {
  const api = {
    getState: vi.fn(async (): Promise<PreGameConnectionState> => signedOut),
    signIn: vi.fn(async (): Promise<PreGameConnectionState> => ({ status: 'needs-team', teams: [team], selectedTeamId: null })),
    selectTeam: vi.fn(async () => ready),
    signOut: vi.fn(async () => signedOut),
    listGames: vi.fn(async (page: number) => ({
      teamId: team.id, page, hasMore: page === 1,
      games: [{ id: page === 1 ? game.gameId : 'older', name: page === 1 ? 'Home game' : 'Older game', opponent: 'Visitors', gameDate: game.date, status: 'final' as const, archived: false }],
    })),
    getGame: vi.fn(async () => game),
  } satisfies PreGameConnectionApi
  return api
}

let root: Root | null = null
const host = document.createElement('div')

async function render(api: PreGameConnectionApi) {
  vi.stubGlobal('electronAPI', { preGame: api })
  document.body.appendChild(host)
  const onGame = vi.fn<(snapshot: PreGameSnapshot) => void>()
  root = createRoot(host)
  await act(async () => root?.render(createElement(Connection, { onGame })))
  return onGame
}

function button(label: string) {
  const match = Array.from(host.querySelectorAll('button')).find(element => element.textContent?.includes(label))
  if (!match) throw new Error(`Missing ${label} button`)
  return match
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
  vi.unstubAllGlobals()
})

it('signs in, clears the password, browses the selected team, and opens a listed game', async () => {
  const api = bridge()
  const onGame = await render(api)
  const form = host.querySelector('form')!
  const email = form.querySelector<HTMLInputElement>('[name=email]')!
  const password = form.querySelector<HTMLInputElement>('[name=password]')!
  email.value = 'coach@example.test'
  password.value = 'test-only-password'
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  expect(api.signIn).toHaveBeenCalledWith('coach@example.test', 'test-only-password')
  expect(password.value).toBe('')

  const select = host.querySelector('select')!
  select.value = team.id
  await act(async () => { select.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(api.selectTeam).toHaveBeenCalledWith(team.id)
  expect(api.listGames).toHaveBeenCalledWith(1)
  await act(async () => button('Load more games').click())
  expect(api.listGames).toHaveBeenLastCalledWith(2)
  expect(button('Older game')).toBeDefined()
  await act(async () => button('Home game').click())
  expect(api.getGame).toHaveBeenCalledWith(game.gameId)
  expect(onGame).toHaveBeenCalledWith(game)
})

it('ignores a game response after the connection is closed', async () => {
  const api = bridge()
  api.getState.mockResolvedValueOnce(ready)
  let receiveGame: (value: PreGameSnapshot) => void = () => undefined
  api.getGame.mockImplementationOnce(() => new Promise(resolve => { receiveGame = resolve }))
  const onGame = await render(api)
  await act(async () => button('Home game').click())
  act(() => root?.unmount())
  root = null
  await act(async () => receiveGame(game))
  expect(onGame).not.toHaveBeenCalled()
})
