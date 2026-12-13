import { safeStorage } from 'electron'
import { parsePreGameSnapshot } from '../src/utils/preGameSnapshot'
import type { PreGameConnectionApi, PreGameConnectionState, PreGameGameSummary, PreGameTeam } from '../src/types/preGameConnection'
import { loadGameDaySnapshot } from './preGameDay'
import { createPreGameClientStorage, isId, isTeamKey, isToken, record, type PreGameCredentials, type PreGameSafeStorage, type PreGameSession } from './preGameClientStorage'

// Public hosted client configuration used by PreGame Bench Desktop.
const PREGAME_ORIGIN = 'https://pre-game.vercel.app'
const SUPABASE_ORIGIN = 'https://iqssetnpbyqjfrufbqlt.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imlxc3NldG5wYnlxamZydWZicWx0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjMyMjI3MDgsImV4cCI6MjA3ODc5ODcwOH0.dt6Rk1FI1LqeBsHdaCdXCiCaBQQVoM0TMzrBJwsXLig'
const GAMES_ROUTE = '/api/mcp/v1/games'
const PAGE_SIZE = 25

class HttpError extends Error {
  constructor(readonly status: number, readonly teamKeyLimit = false) {
    super(status === 429 ? 'PreGame is receiving too many requests. Try again in a moment.' : `PreGame request failed (HTTP ${status}).`)
  }
}

function signedOut(): PreGameConnectionState {
  return { status: 'signed-out', teams: [], selectedTeamId: null }
}

function parseSession(body: unknown): PreGameSession {
  const data = record(body)
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn } = data
  const userId = record(data.user).id
  if (!isId(userId) || !isToken(accessToken) || !isToken(refreshToken) || typeof expiresIn !== 'number' ||
      !Number.isSafeInteger(expiresIn) || expiresIn <= 0 || !Number.isSafeInteger(expiresIn * 1000 + Date.now())) {
    throw new Error('PreGame returned an invalid sign-in response.')
  }
  return { userId, accessToken, refreshToken, expiresAt: Date.now() + expiresIn * 1000 }
}

function parseGameSummary(value: unknown, teamId: string): PreGameGameSummary {
  const { id, teamId: rowTeam, name, opponent, gameDate, status, archivedAt } = record(value)
  if (!isId(id) || rowTeam !== teamId || (name !== null && typeof name !== 'string') ||
      (opponent !== null && typeof opponent !== 'string') ||
      (gameDate !== null && (typeof gameDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(gameDate))) ||
      (archivedAt !== null && typeof archivedAt !== 'string') ||
      (status !== 'scheduled' && status !== 'prepping' && status !== 'live' && status !== 'final' && status !== 'cancelled')) {
    throw new Error('PreGame returned an invalid game list for this team.')
  }
  return { id, name, opponent, gameDate, status, archived: archivedAt !== null }
}

export function createPreGameClient(
  userDataPath: string,
  options: { fetch?: typeof fetch; storage?: PreGameSafeStorage; platform?: NodeJS.Platform } = {},
): PreGameConnectionApi {
  const send = options.fetch ?? fetch
  const storage = createPreGameClientStorage(userDataPath, options.storage ?? safeStorage, options.platform)
  let queue = Promise.resolve()
  let listed: { userId: string; teamId: string; gameIds: Set<string> } | null = null

  // Serialize account changes and token rotation with reads that use their credentials.
  const run = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = queue.then(operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  async function requestJson(url: URL, init: RequestInit, timeoutMs = 12_000): Promise<unknown> {
    const signal = AbortSignal.timeout(timeoutMs)
    let response: Response
    try {
      response = await send(url, { ...init, redirect: 'error', cache: 'no-store', signal })
    } catch {
      throw new Error(signal.aborted ? 'PreGame took too long to respond.' : 'Could not reach PreGame. Check your connection and try again.')
    }
    if (!response.ok) {
      let teamKeyLimit = false
      if (response.status === 400 && url.pathname === '/functions/v1/generate-mobile-api-key') {
        const reason = record(await response.json().catch(() => null)).error
        teamKeyLimit = typeof reason === 'string' && reason.startsWith('Maximum number of API keys')
      } else {
        void response.body?.cancel().catch(() => undefined)
      }
      throw new HttpError(response.status, teamKeyLimit)
    }
    if (response.status === 204) return null
    try {
      return await response.json()
    } catch {
      throw new Error(signal.aborted ? 'PreGame took too long to respond.' : 'PreGame returned an unreadable response.')
    }
  }

  function supabase(path: string, accessToken?: string, body?: object, timeoutMs?: number) {
    return requestJson(new URL(path, SUPABASE_ORIGIN), {
      method: body || path.startsWith('/auth/v1/logout') ? 'POST' : 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }, timeoutMs)
  }

  async function teamsFor(session: PreGameSession): Promise<PreGameTeam[]> {
    const query = new URLSearchParams({ select: 'teams(id,name)', user_id: `eq.${session.userId}` })
    const rows = await supabase(`/rest/v1/team_members?${query}`, session.accessToken)
    if (!Array.isArray(rows)) throw new Error('PreGame returned an invalid team list.')
    const teams = new Map<string, PreGameTeam>()
    for (const row of rows) {
      const joined = record(row).teams
      if (joined === null) continue
      for (const item of Array.isArray(joined) ? joined : [joined]) {
        const { id, name } = record(item)
        if (!isId(id) || typeof name !== 'string' || !name.trim()) throw new Error('PreGame returned an invalid team list.')
        teams.set(id, { id, name })
      }
    }
    return Array.from(teams.values()).sort((left, right) => left.name.localeCompare(right.name))
  }

  async function loadCredentials(): Promise<PreGameCredentials | null> {
    const credentials = await storage.read()
    if (!credentials || credentials.session.expiresAt > Date.now() + 60_000) return credentials
    let refreshed: PreGameSession
    try {
      refreshed = parseSession(await supabase('/auth/v1/token?grant_type=refresh_token', undefined, { refresh_token: credentials.session.refreshToken }))
    } catch (error) {
      if (!(error instanceof HttpError) || ![400, 401, 403, 422].includes(error.status)) throw error
      await storage.clear()
      listed = null
      return null
    }
    if (refreshed.userId !== credentials.session.userId) throw new Error('The saved PreGame sign-in no longer matches your account.')
    credentials.session = refreshed
    await storage.write(credentials)
    return credentials
  }

  async function issueTeamKey(credentials: PreGameCredentials, teamId: string): Promise<string> {
    let payload: unknown
    try {
      payload = await supabase('/functions/v1/generate-mobile-api-key', credentials.session.accessToken, { teamId, deviceName: 'Replay Studio' })
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status === 401) throw new Error('Your PreGame sign-in expired. Sign out and sign in again.')
        if (error.status === 403) throw new Error('Your PreGame account no longer has access to this team.')
        if (error.teamKeyLimit) {
          throw new Error('Your PreGame account has reached its API key limit. Revoke an unused key in PreGame and try again.')
        }
      }
      throw error
    }
    const key = record(payload).apiKey
    if (!isTeamKey(key)) throw new Error('PreGame returned an invalid team connection key.')
    credentials.keys[teamId] = key
    await storage.write(credentials)
    return key
  }

  async function selectedCredentials(): Promise<PreGameCredentials & { selectedTeamId: string }> {
    const credentials = await loadCredentials()
    if (!credentials) throw new Error('Sign in to PreGame again to load games.')
    if (!credentials.selectedTeamId) throw new Error('Choose a PreGame team to load games.')
    return { ...credentials, selectedTeamId: credentials.selectedTeamId }
  }

  function scopedRequest(credentials: PreGameCredentials & { selectedTeamId: string }) {
    const teamId = credentials.selectedTeamId
    const cachedKey = credentials.keys[teamId]
    let key = cachedKey ? Promise.resolve(cachedKey) : undefined
    let replacement: Promise<string> | undefined
    const get = async (url: URL, token: string) => record(await requestJson(url, { headers: { Authorization: `Bearer ${token}` } }))
    return async (route: string) => {
      const url = new URL(route, PREGAME_ORIGIN)
      if (url.origin !== PREGAME_ORIGIN || (url.pathname !== GAMES_ROUTE && !url.pathname.startsWith(`${GAMES_ROUTE}/`))) {
        throw new Error('Invalid PreGame game route.')
      }
      const token = await (key ??= issueTeamKey(credentials, teamId))
      let envelope: Record<string, unknown>
      try {
        envelope = await get(url, token)
      } catch (error) {
        if (!cachedKey || token !== cachedKey || !(error instanceof HttpError) || error.status !== 401) throw error
        key = replacement ??= issueTeamKey(credentials, teamId)
        envelope = await get(url, await key)
      }
      if (envelope.success !== true) throw new Error('PreGame could not load the requested game data.')
      return envelope
    }
  }

  return {
    getState: () => run(async () => {
      const credentials = await loadCredentials()
      if (!credentials) { listed = null; return signedOut() }
      const teams = await teamsFor(credentials.session)
      const team = teams.find(({ id }) => id === credentials.selectedTeamId)
      if (team) return { status: 'ready', teams, selectedTeamId: team.id }
      listed = null
      return { status: 'needs-team', teams, selectedTeamId: null }
    }),
    signIn: (email, password) => run(async () => {
      storage.requireEncryption()
      if (typeof email !== 'string' || !email.trim() || email.length > 254 || typeof password !== 'string' || !password || password.length > 1024) {
        throw new Error('Enter your PreGame email and password.')
      }
      let session: PreGameSession
      try {
        session = parseSession(await supabase('/auth/v1/token?grant_type=password', undefined, { email: email.trim(), password }))
      } catch (error) {
        if (error instanceof HttpError && [400, 401, 403, 422].includes(error.status)) {
          throw new Error('PreGame could not sign you in. Check your email, password, and account confirmation.')
        }
        throw error
      }
      const teams = await teamsFor(session)
      const previous = await storage.read()
      const existing = previous?.session.userId === session.userId ? previous : null
      await storage.write({ version: 1, session, selectedTeamId: null, keys: existing?.keys ?? {} })
      listed = null
      return { status: 'needs-team', teams, selectedTeamId: null }
    }),
    selectTeam: (teamId) => run(async () => {
      if (!isId(teamId)) throw new Error('Choose one of your PreGame teams.')
      const credentials = await loadCredentials()
      if (!credentials) return signedOut()
      const teams = await teamsFor(credentials.session)
      const team = teams.find(({ id }) => id === teamId)
      if (!team) throw new Error('Your PreGame account no longer has access to this team.')
      credentials.selectedTeamId = teamId
      if (credentials.keys[teamId]) await storage.write(credentials)
      else await issueTeamKey(credentials, teamId)
      listed = null
      return { status: 'ready', teams, selectedTeamId: teamId }
    }),
    signOut: () => run(async () => {
      const credentials = await storage.read().catch(() => null)
      await storage.clear()
      listed = null
      if (credentials) {
        await supabase('/auth/v1/logout?scope=local', credentials.session.accessToken, undefined, 3_000).catch(() => undefined)
      }
      return signedOut()
    }),
    listGames: (page) => run(async () => {
      if (!Number.isSafeInteger(page) || page < 1 || page > Math.floor(0x7fff_ffff / PAGE_SIZE)) throw new Error('Invalid PreGame game page.')
      const credentials = await selectedCredentials()
      const teamId = credentials.selectedTeamId
      const query = new URLSearchParams({ archived: 'all', page: String(page), pageSize: String(PAGE_SIZE) })
      const { data, pagination } = await scopedRequest(credentials)(`${GAMES_ROUTE}?${query}`)
      const { page: responsePage, hasMore } = record(pagination)
      if (!Array.isArray(data) || responsePage !== page || typeof hasMore !== 'boolean') throw new Error('PreGame returned an invalid game page.')
      const games = data.map(game => parseGameSummary(game, teamId))
      const userId = credentials.session.userId
      if (page === 1 || listed?.userId !== userId || listed.teamId !== teamId) listed = { userId, teamId, gameIds: new Set() }
      for (const game of games) listed.gameIds.add(game.id)
      return { teamId, games, page, hasMore }
    }),
    getGame: (gameId) => run(async () => {
      if (!isId(gameId)) throw new Error('Choose a PreGame game from the list.')
      const credentials = await selectedCredentials()
      const teamId = credentials.selectedTeamId
      if (listed?.userId !== credentials.session.userId || listed.teamId !== teamId || !listed.gameIds.has(gameId)) {
        throw new Error('Choose a game from your current PreGame team’s list.')
      }
      const get = scopedRequest(credentials)
      let payload: unknown
      try {
        payload = (await get(`${GAMES_ROUTE}/${gameId}/replay`)).data
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 404) throw error
        const team = (await teamsFor(credentials.session)).find(({ id }) => id === teamId)
        if (!team) throw new Error('Your PreGame account no longer has access to this team.')
        payload = await loadGameDaySnapshot(team, gameId, async (path) => (await get(path)).data)
      }
      let snapshot
      try {
        snapshot = parsePreGameSnapshot(payload)
      } catch {
        throw new Error('PreGame returned an invalid replay for this game.')
      }
      if (snapshot.gameId !== gameId || snapshot.teamId !== teamId) throw new Error('The PreGame replay belongs to another game or team.')
      return snapshot
    }),
  }
}
