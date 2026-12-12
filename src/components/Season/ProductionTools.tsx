import { useMemo, useRef, useState } from 'react'
import { Archive, Clapperboard, FileText, Users, X } from 'lucide-react'
import { Button, IconButton, Select, toast } from '@/components/ui'
import { developmentReport, downloadDevelopmentReport } from '@/components/Development/developmentReport'
import { developmentScopes, gameCoachingEntries } from '@/components/Development/developmentModel'
import { EMPTY_JOURNAL, journalKey, useDevelopmentStore } from '@/components/Development/developmentStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import type { ProductionPlan } from '@/types/production'
import type { SeasonGame, SeasonPick } from '@/types/season'
import { playerLabel } from '@/utils/rosterImport'
import { pickKey } from './library'
import { packageClips, readLocalData, readSeasonReels, seasonBackup, SEASON_REELS_STORAGE, type SavedSeasonReel } from './productionToolsModel'
import { parseSeasonBackup, planSeasonRestore, writeSeasonRestore, type SeasonSettings } from './seasonRestore'

const panel = 'min-w-0 space-y-3 rounded-lg border border-border-subtle bg-surface-base p-4'
const check = 'size-4 shrink-0 accent-accent'

interface Props {
  games: SeasonGame[]
  picks: SeasonPick[]
  submit: (plan: ProductionPlan, preview: boolean) => void
  loadReel: (keys: string[]) => void
  settings: SeasonSettings
  updateSettings: (settings: SeasonSettings) => void
  projectIds: string[]
  unavailable: string[]
}

function downloadBackup(backup: ReturnType<typeof seasonBackup>) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `Replay Studio season backup ${backup.exportedAt.slice(0, 10)}.json`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function ProductionTools({ games, picks, submit, loadReel, settings, updateSettings, projectIds, unavailable }: Props) {
  const scopes = useMemo(() => developmentScopes(games), [games])
  const [scopeId, setScopeId] = useState('')
  const scope = scopes.find(({ id }) => id === scopeId) ?? scopes.find(({ players }) => players.length > 0) ?? scopes[0]
  const [players, setPlayers] = useState(() => new Set<string>())
  const [reports, setReports] = useState(false)
  const [narration, setNarration] = useState(false)
  const [name, setName] = useState('')
  const [reels, setReels] = useState(() => readSeasonReels(readLocalData(localStorage, SEASON_REELS_STORAGE)))
  const journals = useDevelopmentStore((state) => state.journals)
  const savedProfiles = useTeamProfileStore((state) => state.savedProfiles)
  const [backup, setBackup] = useState<ReturnType<typeof parseSeasonBackup>>()
  const [readingBackup, setReadingBackup] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const restore = backup && planSeasonRestore(backup, { settings, projectIds, savedProfiles, journals, storage: localStorage })
  const available = useMemo(() => new Set(games.flatMap((game) => game.clips.map((clip) => pickKey({ game, clip })))), [games])

  const entries = useMemo(() => scope?.players.map((player) => {
    const clips = packageClips(scope, player)
    const playable = clips.filter(({ game }) => game.videoUrl)
    return { player, clips, playable }
  }) ?? [], [scope])
  const selected = entries.filter(({ player }) => players.has(player.tag))
  const videoCount = selected.filter(({ playable }) => playable.length > 0).length
  const usedName = reels.some((reel) => reel.name.toLowerCase() === name.trim().toLowerCase())

  async function openBackup(file: File) {
    setReadingBackup(true)
    setBackup(undefined)
    try {
      setBackup(parseSeasonBackup(await file.text()))
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Could not read the season backup.')
    } finally { setReadingBackup(false) }
  }

  function restoreBackup() {
    if (!restore) return
    try {
      writeSeasonRestore(localStorage, restore.changes)
      useDevelopmentStore.setState({ journals: restore.journals })
      useTeamProfileStore.setState({ savedProfiles: restore.savedProfiles })
      updateSettings(restore.settings)
      setReels(restore.reels)
      setBackup(undefined)
      toast('success', restore.reconnect.length ? 'Season backup restored. Reconnect unavailable projects in Games.' : 'Season backup restored.')
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Could not restore the season backup.')
    }
  }

  function setReelLibrary(next: SavedSeasonReel[]) {
    try {
      localStorage.setItem(SEASON_REELS_STORAGE, JSON.stringify(next))
      setReels(next)
      return true
    } catch {
      toast('error', 'Could not update saved season reels.')
      return false
    }
  }

  function exportPackages() {
    if (!scope || (!videoCount && (!reports || !selected.length))) return
    const brand = scope.games.find(({ graphics }) => graphics)?.graphics
    for (const { player, clips, playable } of selected) {
      const label = playerLabel(player)
      if (playable.length) {
        submit({
          title: `${label} - ${scope.label} - Player development`,
          intro: { title: label, context: [scope.label, player.position, 'Player development'].filter(Boolean).join(' · '), brand },
          transitions: 'cut',
          drawings: true,
          narration,
          slides: playable.map((pick) => ({ kind: 'play', title: pick.clip.name, pick })),
        }, false)
      }
      if (reports) {
        const journal = journals[journalKey(scope.id, player.tag)] ?? EMPTY_JOURNAL
        downloadDevelopmentReport(label, developmentReport(label, scope.label, clips, journal, gameCoachingEntries(scope, player)))
      }
    }
    const status = [videoCount ? `${videoCount} ${videoCount === 1 ? 'MP4' : 'MP4s'} queued` : '', reports ? `${selected.length} ${selected.length === 1 ? 'report download' : 'report downloads'} started` : ''].filter(Boolean).join(' · ')
    toast('success', status)
  }

  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
    <section aria-label="Season player packages" className={panel}>
      <h3 className="flex items-center gap-2 text-base font-semibold"><Users size={18} className="text-accent" aria-hidden="true" />Player packages</h3>
      {scope ? <>
        <label className="block text-xs font-medium text-text-secondary">Team and season
          <Select value={scope.id} className="mt-1 block w-full" onChange={(event) => { setScopeId(event.target.value); setPlayers(new Set()) }}>
            {scopes.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </label>
        {entries.length ? <fieldset className="rounded-md border border-border-subtle px-3 pb-2">
          <legend className="px-1 text-xs font-medium">Players</legend>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setPlayers(new Set(entries.filter(({ playable }) => playable.length || reports).map(({ player }) => player.tag)))}>Select all</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPlayers(new Set())}>Clear</Button>
          </div>
          <div className="max-h-56 divide-y divide-border-subtle overflow-y-auto">
            {entries.map(({ player, clips, playable }) => <label key={player.tag} className="flex items-center gap-2 py-2">
              <input type="checkbox" className={check} checked={players.has(player.tag)} disabled={!playable.length && !reports} onChange={(event) => {
                const checked = event.target.checked
                setPlayers((previous) => {
                  const next = new Set(previous)
                  if (checked) next.add(player.tag)
                  else next.delete(player.tag)
                  return next
                })
              }} />
              <span className="min-w-0 flex-1 break-words">{playerLabel(player)}</span>
              <span className="shrink-0 text-xs text-text-secondary">{playable.length} {playable.length === 1 ? 'play' : 'plays'}{clips.length > playable.length && ` · ${clips.length - playable.length} offline`}</span>
            </label>)}
          </div>
        </fieldset> : <p className="text-text-secondary">This team and season has no roster.</p>}
        <label className="flex items-center gap-2"><input type="checkbox" className={check} checked={reports} onChange={(event) => {
          const checked = event.target.checked
          setReports(checked)
          if (!checked) setPlayers((previous) => new Set(entries.filter(({ player, playable }) => playable.length && previous.has(player.tag)).map(({ player }) => player.tag)))
        }} />Include printable development reports</label>
        <label className="flex items-center gap-2"><input type="checkbox" className={check} checked={narration} onChange={(event) => setNarration(event.target.checked)} />Include source project narration</label>
        {narration && <p className="text-xs text-text-secondary">Players receiving a shared play can hear its narration.</p>}
        <p className="text-xs text-text-secondary">Player feedback exclusions apply. MP4s use available footage and save to your export folder through the export queue. Reports include coaching history and objectives.</p>
        <Button type="button" size="sm" disabled={!videoCount && (!reports || !selected.length)} onClick={exportPackages}>
          <FileText size={15} aria-hidden="true" />{videoCount ? `Queue ${videoCount} ${videoCount === 1 ? 'MP4' : 'MP4s'}${reports ? ' and download reports' : ''}` : reports ? 'Download reports' : 'Queue player MP4s'}
        </Button>
      </> : <p className="text-text-secondary">Add a saved game with a team profile and roster to create packages.</p>}
    </section>
    <div className="space-y-4">
      <section aria-label="Saved season reels" className={panel}>
        <h3 className="flex items-center gap-2 text-base font-semibold"><Clapperboard size={18} className="text-accent" aria-hidden="true" />Saved season reels</h3>
        <form className="flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault()
          if (!name.trim() || usedName || !picks.length) return
          if (setReelLibrary([...reels, { name: name.trim(), keys: picks.map(pickKey) }])) setName('')
        }}>
          <input className="min-w-0 flex-1 rounded-md border border-border bg-surface-sunken px-2 py-1.5 text-sm" value={name}
            onChange={(event) => setName(event.target.value)} aria-label="Season reel name" placeholder="Reel name" maxLength={80} />
          <Button size="sm" variant="secondary" type="submit" disabled={!picks.length || !name.trim() || usedName}>Save current reel</Button>
        </form>
        {usedName && <p className="text-xs text-text-secondary">A saved reel already uses this name.</p>}
        {!picks.length && <p className="text-xs text-text-secondary">Add plays to the Reel tab to save a selection.</p>}
        {!!reels.length && <ul className="divide-y divide-border-subtle">
          {reels.map((saved) => {
            const missing = saved.keys.filter((key) => !available.has(key)).length
            return <li key={saved.name} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1"><p className="break-words font-medium">{saved.name}</p>
                <p className="text-xs text-text-secondary">{saved.keys.length} {saved.keys.length === 1 ? 'play' : 'plays'}{missing > 0 && ` · ${missing} unavailable`}</p></div>
              <Button type="button" size="sm" variant="secondary" onClick={() => loadReel(saved.keys)} aria-label={`Load reel ${saved.name}`}>Load</Button>
              <IconButton type="button" size="sm" aria-label={`Remove reel ${saved.name}`} onClick={() => setReelLibrary(reels.filter((reel) => reel !== saved))}><X size={14} /></IconButton>
            </li>
          })}
        </ul>}
      </section>
      <section aria-label="Season backup" className={panel}>
        <h3 className="flex items-center gap-2 text-base font-semibold"><Archive size={18} className="text-accent" aria-hidden="true" />Season backup</h3>
        <p className="text-xs text-text-secondary">Download game and player data, settings, reels, tactical sequences and presentations as JSON. Keep the referenced project and video files with your backup.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => downloadBackup(seasonBackup(games, reels, journals, localStorage, [...projectIds, ...unavailable]))}>Download season backup</Button>
          <Button type="button" size="sm" variant="secondary" disabled={readingBackup} onClick={() => picker.current?.click()}>{readingBackup ? 'Reading backup…' : 'Restore season backup'}</Button>
          <input ref={picker} type="file" accept=".json,application/json" hidden onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void openBackup(file)
          }}/>
        </div>
        {backup && restore && <div className="space-y-2 rounded-md border border-border p-3" aria-label="Review season backup">
          <h4 className="font-medium">Restore backup from {new Date(backup.exportedAt).toLocaleDateString()}?</h4>
          <p className="text-xs text-text-secondary">{backup.projectIds.length} games · {backup.settings.collections.length} collections · {backup.reels.length} saved reels · {backup.sequences.length} tactical sequences · {backup.presentations.length} presentations{backup.presentationDraft && ' and a draft'} · {backup.teamProfiles.length} team profiles · {Object.keys(backup.journals).length} player journals</p>
          <p className="text-xs text-text-secondary">{restore.reconnect.length} projects to reconnect in Games. {restore.conflicts} conflicting or excess entries will be skipped. Local entries take precedence.</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" onClick={restoreBackup}>Confirm restore</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setBackup(undefined)}>Cancel</Button>
          </div>
        </div>}
      </section>
    </div>
  </div>
}
