import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Plus, Trash2, Upload, X } from 'lucide-react'
import { Button, IconButton, Select } from '@/components/ui'
import { CoachingButtonSettings, RosterSettings } from '@/components/Clips/CoachingSettings'
import { looks, type GraphicsStyle } from '@/stores/graphicsStore'
import {
  LINEUP_SLOTS, MAX_GAME_FIELD, MAX_LINEUP_GROUPS, MAX_TEAM_NAME, useTeamProfileStore,
  type LineupCategory, type TeamProfile,
} from '@/stores/teamProfileStore'
import { importLogo } from '@/utils/graphicAssets'
import { playerLabel } from '@/utils/rosterImport'

const field = 'w-full min-w-0 rounded-md border border-border bg-surface-sunken px-2 py-1.5 text-xs text-text-primary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'
const sections = ['Details', 'Roster', 'Lines', 'Coaching'] as const

type ProfileAction = { kind: 'new' | 'clear' } | { kind: 'load'; id: string }

export default function TeamProfiles() {
  const version = useTeamProfileStore((state) => state.scopeVersion)
  return <ProfileEditor key={version} />
}

function ProfileEditor() {
  const team = useTeamProfileStore((state) => state.active)
  const library = useTeamProfileStore((state) => state.savedProfiles)
  const [section, setSection] = useState<(typeof sections)[number]>('Details')
  const [message, setMessage] = useState<{ error: boolean; text: string }>()
  const [pending, setPending] = useState<ProfileAction>()
  const [editing, setEditing] = useState(false)
  const [forget, setForget] = useState(false)
  const saved = team && library.find((profile) => profile.id === team.id)

  function changeProfile(action: ProfileAction) {
    const state = useTeamProfileStore.getState()
    if (action.kind === 'load') state.selectSavedProfile(action.id)
    if (action.kind === 'new') state.createProfile()
    if (action.kind === 'clear') state.clearProfile()
  }

  function requestProfile(action: ProfileAction) {
    if (team && (!saved || (saved !== team && JSON.stringify(saved) !== JSON.stringify(team)))) {
      setPending(action)
      setForget(false)
    } else {
      changeProfile(action)
    }
  }

  function saveToLibrary() {
    const error = useTeamProfileStore.getState().saveProfile()
    setMessage({ error: Boolean(error), text: error ?? 'Saved to the team library.' })
  }

  return (
    <section className="space-y-3 text-xs text-text-secondary" aria-label="Team profiles" onKeyDown={(event) => {
      if (event.target instanceof HTMLSelectElement) event.stopPropagation()
    }}>
      <div className="flex flex-wrap items-center gap-2">
        {library.length > 0 && (
          <Select disabled={editing} aria-label="Use a saved team profile" value="" className="min-w-0 flex-1 !text-xs" onChange={(event) => requestProfile({ kind: 'load', id: event.target.value })}>
            <option value="" disabled>Use a saved team…</option>
            {library.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}{profile.season ? ` · ${profile.season}` : ''}</option>)}
          </Select>
        )}
        <Button type="button" size="sm" variant="secondary" disabled={editing} onClick={() => requestProfile({ kind: 'new' })}>
          <Plus size={14} aria-hidden="true" /> New team
        </Button>
      </div>

      {team ? (
        <>
          <div className="rounded-md border border-border-subtle bg-surface-base p-2.5">
            <div className="mb-2 flex min-w-0 items-center gap-2">
              {team.graphics.logo && <img className="h-8 w-8 shrink-0 object-contain" src={team.graphics.logo} alt="" />}
              <h3 className="truncate text-sm font-semibold text-text-primary" title={team.name}>{team.name}</h3>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button type="button" size="sm" variant="secondary" disabled={editing} onClick={saveToLibrary}>
                {saved ? 'Update library copy' : 'Save to library'}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={editing} onClick={() => requestProfile({ kind: 'clear' })}>Clear from project</Button>
              {saved && (
                <IconButton size="sm" aria-label="Remove saved copy from team library" title="Remove saved copy from team library" onClick={() => { setForget(true); setPending(undefined) }}>
                  <Trash2 size={14} />
                </IconButton>
              )}
            </div>
            {editing && <p className="mt-2">Apply or discard team details before saving or switching.</p>}
            {!editing && message && <p role={message.error ? 'alert' : 'status'} className={`mt-2 ${message.error ? 'text-error' : 'text-success'}`}>{message.text}</p>}
            {pending && (
              <div className="mt-2 space-y-2 border-t border-border-subtle pt-2">
                <p>{saved ? 'The current profile has changes. Update the library copy to keep them for reuse.' : 'Save this profile to the library to use it again.'}</p>
                <div className="flex flex-wrap gap-1.5">
                  <Button type="button" size="sm" variant="secondary" disabled={editing} onClick={() => changeProfile(pending)}>
                    {pending.kind === 'clear' ? 'Clear profile' : 'Switch profile'}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setPending(undefined)}>Cancel</Button>
                </div>
              </div>
            )}
            {forget && (
              <div className="mt-2 space-y-2 border-t border-border-subtle pt-2">
                <p>Remove this saved copy from your team library?</p>
                <div className="flex flex-wrap gap-1.5">
                  <Button type="button" size="sm" variant="secondary" onClick={() => {
                    const error = useTeamProfileStore.getState().removeSavedProfile(team.id)
                    setMessage({ error: Boolean(error), text: error ?? 'Removed from the team library.' })
                    setForget(false)
                  }}>Remove saved copy</Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setForget(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-md bg-surface-sunken p-1" role="group" aria-label="Team profile settings">
            {sections.map((value) => (
              <Button type="button" key={value} size="sm" variant={section === value ? 'primary' : 'ghost'} aria-pressed={section === value}
                className="min-w-0 !px-1" disabled={editing} onClick={() => setSection(value)}>{value}</Button>
            ))}
          </div>
          {section === 'Details' && <ProfileDetails team={team} onEditing={setEditing} />}
          {section === 'Roster' && <RosterSettings />}
          {section === 'Lines' && <ProfileLineup team={team} />}
          {section === 'Coaching' && <CoachingButtonSettings />}
        </>
      ) : <p>Create a team profile to use its roster, coaching buttons, and graphics in this project.</p>}
    </section>
  )
}

function ProfileDetails({ team, onEditing }: { team: TeamProfile, onEditing: (value: boolean) => void }) {
  const [draft, setDraft] = useState(() => ({ name: team.name, season: team.season, opponent: team.opponent, graphics: team.graphics }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const dirty = draft.name !== team.name || draft.season !== team.season || draft.opponent !== team.opponent || draft.graphics !== team.graphics

  useEffect(() => onEditing(dirty || busy), [dirty, busy, onEditing])

  function submit(event: FormEvent) {
    event.preventDefault()
    const store = useTeamProfileStore.getState()
    const message = store.updateDetails(draft)
    if (message) {
      setError(message)
      return
    }
    const current = useTeamProfileStore.getState().active
    if (current) setDraft({ name: current.name, season: current.season, opponent: current.opponent, graphics: current.graphics })
    setError('')
  }

  return (
    <div className="space-y-3">
      <form onSubmit={submit} className="space-y-2.5" aria-label="Team details">
        <label className="grid gap-1">Team name
          <input className={field} required maxLength={MAX_TEAM_NAME} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid min-w-0 gap-1">Season
            <input className={field} maxLength={MAX_GAME_FIELD} value={draft.season} onChange={(event) => setDraft({ ...draft, season: event.target.value })} />
          </label>
          <label className="grid min-w-0 gap-1">Opponent
            <input className={field} maxLength={MAX_GAME_FIELD} value={draft.opponent} onChange={(event) => setDraft({ ...draft, opponent: event.target.value })} />
          </label>
        </div>
        <fieldset className="space-y-2 rounded-md border border-border-subtle p-2.5">
          <legend className="px-1 font-semibold text-text-primary">Team graphics</legend>
          <label className="grid gap-1">Style
            <Select fullWidth className="!text-xs" value={draft.graphics.style} onChange={(event) => setDraft({ ...draft, graphics: { ...draft.graphics, style: event.target.value as GraphicsStyle } })}>
              {(Object.keys(looks) as GraphicsStyle[]).map((style) => <option key={style} value={style}>{looks[style].name}</option>)}
            </Select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(['primary', 'accent'] as const).map((color) => (
              <label key={color} className="flex items-center gap-2">
                <input type="color" className="h-8 w-9 shrink-0 cursor-pointer rounded border border-border bg-surface-sunken" value={draft.graphics[color]}
                  onChange={(event) => setDraft({ ...draft, graphics: { ...draft.graphics, [color]: event.target.value } })} />
                {color === 'primary' ? 'Primary' : 'Accent'}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="file" ref={input} hidden aria-label="Choose team logo" accept="image/png,image/jpeg,image/webp" onChange={async (event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (!file) return
              setBusy(true)
              setError('')
              try {
                const logo = await importLogo(file)
                setDraft((current) => ({ ...current, graphics: { ...current.graphics, logo } }))
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : 'Unable to load the logo.')
              } finally {
                setBusy(false)
              }
            }} />
            {draft.graphics.logo && <img className="h-9 w-9 object-contain" src={draft.graphics.logo} alt="Team logo" />}
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
              <Upload size={14} aria-hidden="true" /> {busy ? 'Importing…' : draft.graphics.logo ? 'Change logo' : 'Add logo'}
            </Button>
            {draft.graphics.logo && <IconButton size="sm" disabled={busy} aria-label="Remove team logo" onClick={() => setDraft({ ...draft, graphics: { ...draft.graphics, logo: '' } })}><X size={14} /></IconButton>}
          </div>
        </fieldset>
        <Button type="submit" size="sm" disabled={busy || !dirty || !draft.name.trim()}>Apply team details</Button>
        {dirty && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => {
          setDraft({ name: team.name, season: team.season, opponent: team.opponent, graphics: team.graphics })
          setError('')
        }}>Discard changes</Button>}
        {error && <p role="alert" className="text-error">{error}</p>}
      </form>
      <div className="space-y-1 border-t border-border-subtle pt-2">
        <h4 className="font-semibold text-text-primary">Title templates</h4>
        {team.titleTemplates.length > 0 && (
          <ul className="max-h-24 space-y-1 overflow-auto">
            {team.titleTemplates.map((template) => <li key={template.id} className="break-words">{template.name}</li>)}
          </ul>
        )}
        <p>Manage team templates in Graphics → Titles.</p>
      </div>
    </div>
  )
}

function ProfileLineup({ team }: { team: TeamProfile }) {
  const categories: { key: LineupCategory; title: string; unit: string }[] = [
    { key: 'forwardLines', title: 'Forward lines', unit: 'Line' },
    { key: 'defensivePairs', title: 'Defensive pairs', unit: 'Pair' },
  ]
  return (
    <div className="space-y-3">
      {team.roster.length === 0 && <p>Add players to the roster to assign them to lines and pairs.</p>}
      {categories.map(({ key, title, unit }) => (
        <section key={key} className="space-y-2" aria-label={title}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-text-primary">{title}</h3>
            <Button type="button" size="sm" variant="secondary" disabled={team[key].length >= MAX_LINEUP_GROUPS}
              onClick={() => useTeamProfileStore.getState().addGroup(key)}>
              <Plus size={14} aria-hidden="true" /> Add {unit.toLowerCase()}
            </Button>
          </div>
          {team[key].map((group, index) => (
            <fieldset key={group.id} className="min-w-0 space-y-1.5 rounded-md border border-border-subtle bg-surface-base p-2">
              <legend className="px-1 font-medium text-text-primary">{unit} {index + 1}</legend>
              {LINEUP_SLOTS[key].map((role, slot) => (
                <label key={role} className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2">
                  {role}
                  <Select fullWidth className="min-w-0 !px-2 !text-xs" value={group.players[slot]} disabled={!team.roster.length}
                    onChange={(event) => useTeamProfileStore.getState().assignPlayer(key, group.id, slot, event.target.value)}>
                    <option value="">Unassigned</option>
                    {team.roster.map((player) => (
                      <option key={player.tag} value={player.tag} disabled={group.players.some((tag, ownSlot) => slot !== ownSlot && player.tag === tag)}>{playerLabel(player)}</option>
                    ))}
                  </Select>
                </label>
              ))}
              <Button type="button" size="sm" variant="ghost" className="!px-1" onClick={() => useTeamProfileStore.getState().removeGroup(key, group.id)}>
                <Trash2 size={13} aria-hidden="true" /> Remove {unit.toLowerCase()} {index + 1}
              </Button>
            </fieldset>
          ))}
        </section>
      ))}
    </div>
  )
}
