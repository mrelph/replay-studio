// @vitest-environment node
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreGameClient } from './preGameClient'
import type { PreGameSafeStorage } from './preGameClientStorage'

vi.mock('electron', () => ({ safeStorage: {} }))

const userId = 'a0000000-0000-0000-0000-000000000001'
const teamId = 'a0000000-0000-0000-0000-000000000002'
const otherTeam = 'a0000000-0000-0000-0000-000000000003'
const gameId = 'a0000000-0000-0000-0000-000000000004'
const secondGameId = 'a0000000-0000-0000-0000-000000000005'
const gameRoute = '/api/mcp/v1/games'
const apiOrigin = 'https://pre-game.vercel.app'
const authOrigin = 'https://iqssetnpbyqjfrufbqlt.supabase.co'

const team = { id: teamId, name: 'Home Team' }
const snapshot = {
  version: 1, gameId, teamId, teamName: team.name, opponent: 'Visitors', date: '2026-12-12', season: '', score: '',
  roster: [], lines: [], plays: [], media: [],
}

function cipher(bytes: Buffer) {
  return Buffer.from(bytes.map(byte => byte ^ 0xaa))
}

function fixture(directory: string, backend: ReturnType<PreGameSafeStorage['getSelectedStorageBackend']> = 'gnome_libsecret') {
  const controls = {
    expiresIn: 3600,
    rejectFirstGameKey: false,
    listTeam: teamId,
    replayStatus: 200,
    replayTeam: teamId,
    logoutOffline: false,
  }
  let keysIssued = 0
  const storage: PreGameSafeStorage = {
    isEncryptionAvailable: vi.fn(() => true),
    getSelectedStorageBackend: () => backend,
    encryptString: vi.fn((plain) => cipher(Buffer.from(plain))),
    decryptString: vi.fn((encrypted) => cipher(encrypted).toString()),
  }
  const send = vi.fn(async (input: URL | RequestInfo, options?: RequestInit) => {
    const url = new URL(String(input))
    const auth = new Headers(options?.headers).get('Authorization')
    expect(options?.redirect).toBe('error')
    expect(options?.signal).toBeInstanceOf(AbortSignal)
    if (url.origin === authOrigin) {
      if (url.pathname === '/auth/v1/token') {
        expect(options?.method).toBe('POST')
        expect(auth).toBeNull()
        const body = JSON.parse(String(options?.body))
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          expect(body).toEqual({ refresh_token: 'refresh-token' })
          return Response.json({ user: { id: userId }, access_token: 'refreshed-jwt', refresh_token: 'rotated-token', expires_in: 3600 })
        }
        expect(url.searchParams.get('grant_type')).toBe('password')
        expect(body).toEqual({ email: 'coach@example.test', password: 'password-any' })
        return Response.json({ user: { id: userId }, access_token: 'supabase-jwt', refresh_token: 'refresh-token', expires_in: controls.expiresIn })
      }
      if (url.pathname === '/rest/v1/team_members') {
        expect(['Bearer supabase-jwt', 'Bearer refreshed-jwt']).toContain(auth)
        expect(url.searchParams.get('select')).toBe('teams(id,name)')
        expect(url.searchParams.get('user_id')).toBe(`eq.${userId}`)
        return Response.json([{ teams: team }])
      }
      if (url.pathname === '/functions/v1/generate-mobile-api-key') {
        expect(['Bearer supabase-jwt', 'Bearer refreshed-jwt']).toContain(auth)
        expect(JSON.parse(String(options?.body))).toEqual({ teamId, deviceName: 'Replay Studio' })
        return Response.json({ apiKey: `rck_mobile_key${++keysIssued}` })
      }
      if (url.pathname === '/auth/v1/logout') {
        expect(url.searchParams.get('scope')).toBe('local')
        expect(options?.method).toBe('POST')
        if (controls.logoutOffline) throw new TypeError('network unavailable')
        return new Response(null, { status: 204 })
      }
    }
    expect(url.origin).toBe(apiOrigin)
    expect(auth).toMatch(/^Bearer rck_mobile_key\d+$/)
    expect(options?.method).toBeUndefined()
    if (url.pathname === gameRoute) {
      if (controls.rejectFirstGameKey && auth === 'Bearer rck_mobile_key1') return new Response(null, { status: 401 })
      expect(url.searchParams.get('archived')).toBe('all')
      expect(url.searchParams.get('pageSize')).toBe('25')
      const page = Number(url.searchParams.get('page'))
      const id = page === 1 ? gameId : secondGameId
      return Response.json({
        success: true, pagination: { page, hasMore: page === 1 }, data: [{
          id, teamId: controls.listTeam, name: null, opponent: 'Visitors', gameDate: null, status: 'final', archivedAt: null,
        }],
      })
    }
    if (url.pathname === `${gameRoute}/${gameId}/replay` || url.pathname === `${gameRoute}/${secondGameId}/replay`) {
      if (controls.replayStatus !== 200) return new Response('<html>Request failed</html>', { status: controls.replayStatus, headers: { 'Content-Type': 'text/html' } })
      const requestedGame = url.pathname.slice(gameRoute.length + 1, -'/replay'.length)
      return Response.json({ success: true, data: { ...snapshot, gameId: requestedGame, teamId: controls.replayTeam, secret: 'extra data' } })
    }
    if (url.pathname === `${gameRoute}/${gameId}`) {
      return Response.json({ success: true, data: { id: gameId, teamId, status: 'scheduled', opponent: 'Visitors', gameDate: null } })
    }
    if (url.pathname === `${gameRoute}/${gameId}/roster`) return Response.json({ success: true, data: { gameId, rows: [] } })
    if (url.pathname === `${gameRoute}/${gameId}/lines`) return Response.json({ success: true, data: { gameId, units: [] } })
    if (url.pathname === `${gameRoute}/${gameId}/events`) {
      return Response.json({ success: true, data: { restartEpoch: 0, nextCursor: '0', hasMore: false, events: [] } })
    }
    throw new Error(`Unexpected test route ${url.pathname}`)
  })
  const openClient = () => createPreGameClient(directory, { storage, fetch: send, platform: 'linux' })
  const client = openClient()
  const signIn = () => client.signIn(' coach@example.test ', 'password-any')
  const connect = async () => {
    await signIn()
    await client.selectTeam(teamId)
  }
  const callsTo = (path: string) => send.mock.calls.filter(([input]) => new URL(String(input)).pathname === path)
  return { client, openClient, signIn, connect, send, controls, callsTo, storage }
}

describe('PreGame desktop connection', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'replay-pregame-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it('uses Supabase for sign-in, a scoped key for games, and persists only encrypted credentials', async () => {
    const { client, signIn, openClient, storage, callsTo } = fixture(directory)
    expect(await client.getState()).toEqual({ status: 'signed-out', teams: [], selectedTeamId: null })
    expect(await signIn()).toEqual({ status: 'needs-team', teams: [team], selectedTeamId: null })
    expect(await client.selectTeam(teamId)).toEqual({ status: 'ready', teams: [team], selectedTeamId: teamId })
    const sessionFile = join(directory, 'pre-game-session.enc')
    expect(storage.encryptString).toHaveBeenCalledTimes(2)
    const contents = await readFile(sessionFile, 'utf8')
    expect(contents).not.toContain('supabase-jwt')
    expect(contents).not.toContain('rck_mobile_key1')
    if (process.platform !== 'win32') expect((await stat(sessionFile)).mode & 0o777).toBe(0o600)
    const reopened = openClient()
    expect(await reopened.getState()).toEqual({ status: 'ready', teams: [team], selectedTeamId: teamId })
    expect(await reopened.listGames(1)).toMatchObject({ teamId, games: [{ id: gameId }], page: 1, hasMore: true })
    expect(await reopened.listGames(2)).toMatchObject({ teamId, games: [{ id: secondGameId }], page: 2, hasMore: false })
    expect(await reopened.getGame(gameId)).toEqual(snapshot)
    expect(await reopened.getGame(secondGameId)).toMatchObject({ gameId: secondGameId })
    expect(callsTo('/functions/v1/generate-mobile-api-key')).toHaveLength(1)
  })

  it('refreshes expired Supabase sessions once and replaces a rejected team key once', async () => {
    const { client, connect, controls, callsTo } = fixture(directory)
    controls.expiresIn = 10
    controls.rejectFirstGameKey = true
    await connect()
    await Promise.all([client.listGames(1), client.listGames(2)])
    expect(callsTo('/auth/v1/token')).toHaveLength(2)
    expect(callsTo('/functions/v1/generate-mobile-api-key')).toHaveLength(2)
    expect(callsTo(gameRoute)).toHaveLength(3)
  })

  it('rejects foreign teams, unlisted games, unsafe paths, and mismatched replays', async () => {
    const { client, connect, controls, callsTo } = fixture(directory)
    await connect()
    await expect(client.selectTeam(otherTeam)).rejects.toThrow('no longer has access')
    await expect(client.getGame('../roster?team=x')).rejects.toThrow('Choose a PreGame game')
    await expect(client.getGame(secondGameId)).rejects.toThrow('current PreGame team')
    controls.listTeam = otherTeam
    await expect(client.listGames(1)).rejects.toThrow('invalid game list')
    controls.listTeam = teamId
    await client.listGames(1)
    controls.replayTeam = otherTeam
    await expect(client.getGame(gameId)).rejects.toThrow('another game or team')
    expect(callsTo(`${gameRoute}/${secondGameId}/replay`)).toHaveLength(0)
  })

  it('uses the older read-only Game Day endpoints only when the replay route is missing', async () => {
    const { client, connect, controls, callsTo } = fixture(directory)
    await connect()
    await client.listGames(1)
    controls.replayStatus = 403
    await expect(client.getGame(gameId)).rejects.toThrow('HTTP 403')
    expect(callsTo(`${gameRoute}/${gameId}`)).toHaveLength(0)
    controls.replayStatus = 404
    expect(await client.getGame(gameId)).toMatchObject({ gameDayOnly: true, gameId, teamId })
    expect(callsTo(`${gameRoute}/${gameId}/events`)).toHaveLength(1)
  })

  it('fails closed on Linux without a system keyring', async () => {
    const { client, signIn, send, storage } = fixture(directory, 'basic_text')
    await expect(client.getState()).resolves.toMatchObject({ status: 'signed-out' })
    expect(storage.isEncryptionAvailable).not.toHaveBeenCalled()
    await expect(signIn()).rejects.toThrow('system credential store')
    expect(send).not.toHaveBeenCalled()
    expect(storage.encryptString).not.toHaveBeenCalled()
  })

  it('removes the account and team keys locally when signing out offline', async () => {
    const { client, connect, controls, openClient } = fixture(directory)
    await connect()
    controls.logoutOffline = true
    expect(await client.signOut()).toMatchObject({ status: 'signed-out' })
    expect(await openClient().getState()).toMatchObject({ status: 'signed-out' })
    await expect(readFile(join(directory, 'pre-game-session.enc'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
