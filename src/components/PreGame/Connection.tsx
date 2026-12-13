import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'
import { Badge, Button, Select } from '@/components/ui'
import type { PreGameSnapshot } from '@/types/preGame'
import type { PreGameConnectionState, PreGameGameSummary, PreGameGamesPage } from '@/types/preGameConnection'

const inputClass = 'w-full rounded-md border border-border bg-surface-sunken px-3 py-1.5 text-sm text-text-primary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'
const statusLabels: Record<PreGameGameSummary['status'], string> = {
  scheduled: 'Scheduled', prepping: 'In prep', live: 'Live', final: 'Final', cancelled: 'Cancelled',
}
const gameDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })

function gameDate(value: string | null) {
  if (!value) return 'Date not set'
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime()) ? 'Date not set' : gameDateFormat.format(date)
}

export default function Connection({ onGame }: { onGame: (game: PreGameSnapshot) => void }) {
  const api = window.electronAPI?.preGame
  const [connection, setConnection] = useState<PreGameConnectionState | null>(null)
  const [gamesPage, setGamesPage] = useState<PreGameGamesPage | null>(null)
  const [working, setWorking] = useState('Checking PreGame connection…')
  const [error, setError] = useState('')
  const mounted = useRef(false)
  const pending = useRef(false)

  useEffect(() => {
    mounted.current = true
    if (!api) return () => { mounted.current = false }
    let active = true
    void (async () => {
      try {
        const state = await api.getState()
        if (!active) return
        setConnection(state)
        if (state.status !== 'ready') return
        setWorking('Loading games…')
        const page = await api.listGames(1)
        if (active) {
          if (page.teamId !== state.selectedTeamId) throw new Error('Your PreGame team changed. Check the connection again.')
          setGamesPage(page)
        }
      } catch (cause) {
        if (active) setError(connectionError(cause))
      } finally {
        if (active) setWorking('')
      }
    })()
    return () => { active = false; mounted.current = false }
  }, [api])

  if (!api) return <p className="text-sm text-text-secondary">Open Replay Studio on your desktop to connect to PreGame.</p>

  const busy = working !== ''

  async function run(label: string, task: () => Promise<void>) {
    if (busy || pending.current) return
    pending.current = true
    setWorking(label)
    setError('')
    try {
      await task()
    } catch (cause) {
      if (mounted.current) setError(connectionError(cause))
    } finally {
      pending.current = false
      if (mounted.current) setWorking('')
    }
  }

  async function showConnection(state: PreGameConnectionState) {
    if (!api || !mounted.current) return
    setConnection(state)
    setGamesPage(null)
    if (state.status === 'ready') {
      setWorking('Loading games…')
      const page = await api.listGames(1)
      if (page.teamId !== state.selectedTeamId) throw new Error('Your PreGame team changed. Check the connection again.')
      if (mounted.current) setGamesPage(page)
    }
  }

  const signIn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const email = String(fields.get('email') ?? '')
    const password = String(fields.get('password') ?? '')
    const passwordField = form.elements.namedItem('password')
    if (passwordField instanceof HTMLInputElement) passwordField.value = ''
    void run('Signing in…', async () => showConnection(await api.signIn(email, password)))
  }

  const refresh = () => void run('Checking PreGame connection…', async () => showConnection(await api.getState()))
  const signOut = () => void run('Signing out…', async () => showConnection(await api.signOut()))

  const nextPage = () => {
    if (!gamesPage?.hasMore) return
    void run('Loading more games…', async () => {
      const next = await api.listGames(gamesPage.page + 1)
      if (!mounted.current) return
      if (gamesPage.teamId !== next.teamId) throw new Error('Your PreGame team changed. Check the connection again.')
      const existingIds = new Set(gamesPage.games.map(game => game.id))
      setGamesPage({ ...next, games: [...gamesPage.games, ...next.games.filter(game => !existingIds.has(game.id))] })
    })
  }

  const openGame = (gameId: string) => void run('Opening game…', async () => {
    const snapshot = await api.getGame(gameId)
    if (!mounted.current) return
    if (snapshot.teamId !== connection?.selectedTeamId || snapshot.gameId !== gameId) {
      throw new Error('The PreGame replay belongs to another game or team.')
    }
    onGame(snapshot)
  })

  return (
    <section aria-label="PreGame connection" className="space-y-3">
      {connection?.status === 'signed-out' && (
        <form onSubmit={signIn} className="space-y-3" aria-label="Sign in to PreGame">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-medium text-text-secondary">
              PreGame email
              <input className={inputClass} name="email" type="email" autoComplete="username" maxLength={254} required disabled={busy} />
            </label>
            <label className="grid gap-1 text-xs font-medium text-text-secondary">
              Password
              <input className={inputClass} name="password" type="password" autoComplete="current-password" maxLength={1024} required disabled={busy} />
            </label>
          </div>
          <Button type="submit" disabled={busy}>Sign in to PreGame</Button>
        </form>
      )}

      {connection && connection.status !== 'signed-out' && (
        <div className="flex flex-wrap items-end gap-2">
          {connection.teams.length ? (
            <label className="grid min-w-[9rem] flex-1 gap-1 text-xs font-medium text-text-secondary">
              PreGame team
              <Select
                fullWidth
                value={connection.selectedTeamId ?? ''}
                disabled={busy}
                onChange={(event) => {
                  const id = event.target.value
                  void run('Connecting team…', async () => showConnection(await api.selectTeam(id)))
                }}
              >
                <option value="" disabled>Choose a team</option>
                {connection.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
              </Select>
            </label>
          ) : <p className="flex-1 text-sm text-text-secondary">Your PreGame account has no teams.</p>}
          <Button type="button" variant="ghost" disabled={busy} onClick={signOut}>Sign out</Button>
        </div>
      )}

      {gamesPage && (
        <div className="space-y-2">
          {gamesPage.games.length ? (
            <ul aria-label="PreGame games" className="max-h-64 divide-y divide-border-subtle overflow-y-auto rounded-md border border-border-subtle bg-surface-base">
              {gamesPage.games.map(game => (
                <li key={game.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openGame(game.id)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-elevated focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-wait"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-text-primary">{game.name?.trim() || game.opponent?.trim() || 'Untitled game'}</span>
                      <span className="block text-xs text-text-tertiary">{gameDate(game.gameDate)}</span>
                    </span>
                    <Badge variant={game.status === 'live' ? 'accent' : 'default'}>{game.archived ? 'Archived' : statusLabels[game.status]}</Badge>
                    <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-text-secondary">This team has no games.</p>}
          {gamesPage.hasMore && <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={nextPage}>Load more games</Button>}
        </div>
      )}

      <div role="status" className={working ? 'flex items-center gap-2 text-sm text-text-secondary' : 'sr-only'}>
        {working && <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />}{working}
      </div>
      {error && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-error">{error}</p>
          {connection?.status !== 'signed-out' && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={refresh}>Check connection</Button>
              {!connection && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={signOut}>Reset sign-in</Button>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function connectionError(cause: unknown) {
  if (!(cause instanceof Error)) return 'Could not connect to PreGame. Try again.'
  // Electron prefixes exceptions thrown by invoke handlers with the channel name.
  return cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}
