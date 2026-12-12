import { useState, type ChangeEvent, type FormEvent } from 'react'
import { Plus, Trash2, Upload } from 'lucide-react'
import { Button, IconButton, Modal } from '@/components/ui'
import { MAX_COACHING_PRESETS, useCoachingStore, type CoachingPreset } from '@/stores/coachingStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import { MAX_TAG_LENGTH } from '@/utils/clipTags'
import { MAX_POSITION_LENGTH, MAX_ROSTER_BYTES, parseRoster, playerLabel, type RosterPlayer } from '@/utils/rosterImport'

const fieldClass = 'min-w-0 rounded-md border border-border bg-surface-sunken px-2.5 py-1.5 text-xs text-text-primary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'

export default function CoachingSettings({ onClose }: { onClose: () => void }) {
  const version = useTeamProfileStore((state) => state.scopeVersion)
  return (
    <Modal open title="Coaching settings" onClose={onClose} maxWidth="max-w-xl">
      <div key={version} className="space-y-5 p-5">
        <CoachingButtonSettings />
        <div className="border-t border-border-subtle pt-4">
          <h3 className="mb-2 text-sm font-semibold text-text-primary">Roster</h3>
          <RosterSettings />
        </div>
      </div>
    </Modal>
  )
}

export function CoachingButtonSettings() {
  const presets = useCoachingStore((s) => s.presets)
  const savePreset = useCoachingStore((s) => s.savePreset)
  const removePreset = useCoachingStore((s) => s.removePreset)
  const [draft, setDraft] = useState<CoachingPreset | null>(() => presets[0] ?? null)
  const [presetError, setPresetError] = useState('')

  function editPreset(preset: CoachingPreset | null) {
    setDraft(preset)
    setPresetError('')
  }

  function submitPreset(event: FormEvent) {
    event.preventDefault()
    if (!draft) return
    const error = savePreset(draft)
    setPresetError(error ?? '')
    if (!error) setDraft(useCoachingStore.getState().presets.find((preset) => preset.id === draft.id) ?? null)
  }

  return (
    <section className="space-y-3" aria-label="Coaching buttons">
      <div className="flex flex-wrap items-center gap-2">
        {presets.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            variant={draft?.id === preset.id ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => editPreset(preset)}
          >
            <span aria-hidden="true" className="h-2 w-2 rounded-full ring-1 ring-white/15" style={{ background: preset.color }} />
            {preset.label}
          </Button>
        ))}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={presets.length >= MAX_COACHING_PRESETS}
          onClick={() => editPreset({ id: crypto.randomUUID(), label: '', color: '#3b82f6', preRoll: 8, postRoll: 4 })}
        >
          <Plus className="h-3.5 w-3.5" /> New button
        </Button>
      </div>

      {draft && (
        <form onSubmit={submitPreset} className="space-y-3 rounded-lg border border-border-subtle bg-surface-base p-3">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <label className="grid gap-1 text-xs text-text-secondary">
              Button name
              <input className={fieldClass} value={draft.label} maxLength={MAX_TAG_LENGTH} required onChange={(event) => setDraft({ ...draft, label: event.target.value })} />
            </label>
            <label className="grid gap-1 text-xs text-text-secondary">
              Color
              <input className={`${fieldClass} h-[30px] w-14 px-1 py-0.5`} type="color" value={draft.color} onChange={(event) => setDraft({ ...draft, color: event.target.value })} />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="grid gap-1 text-xs text-text-secondary">
              Pre-roll (s)
              <input className={fieldClass} type="number" min={0} max={60} step={0.1} required value={Number.isNaN(draft.preRoll) ? '' : draft.preRoll} onChange={(event) => setDraft({ ...draft, preRoll: event.target.valueAsNumber })} />
            </label>
            <label className="grid gap-1 text-xs text-text-secondary">
              Post-roll (s)
              <input className={fieldClass} type="number" min={0} max={60} step={0.1} required value={Number.isNaN(draft.postRoll) ? '' : draft.postRoll} onChange={(event) => setDraft({ ...draft, postRoll: event.target.valueAsNumber })} />
            </label>
            <label className="grid gap-1 text-xs text-text-secondary">
              Shortcut
              <input className={fieldClass} value={draft.hotkey ?? ''} placeholder="Shift+G" spellCheck={false} onChange={(event) => setDraft({ ...draft, hotkey: event.target.value })} />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-1 items-center gap-1.5 text-xs text-text-secondary">
              <input type="checkbox" checked={!!draft.favorite} onChange={(event) => setDraft({ ...draft, favorite: event.target.checked })} />
              Pin above other buttons
            </label>
            {presets.some((preset) => preset.id === draft.id) && (
              <IconButton
                type="button"
                size="sm"
                title={`Remove ${draft.label} button`}
                aria-label={`Remove ${draft.label} button`}
                onClick={() => {
                  removePreset(draft.id)
                  editPreset(presets.find((preset) => preset.id !== draft.id) ?? null)
                }}
                className="hover:!text-error"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </IconButton>
            )}
            <Button type="submit" size="sm">Save button</Button>
          </div>
          {presetError && <p role="alert" className="text-xs text-error">{presetError}</p>}
        </form>
      )}
    </section>
  )
}

type PlayerDraft = Omit<RosterPlayer, 'tag'> & { tag?: string }

export function RosterSettings() {
  const roster = useCoachingStore((s) => s.roster)
  const [player, setPlayer] = useState<PlayerDraft | null>(null)
  const [playerError, setPlayerError] = useState('')
  const [rosterInput, setRosterInput] = useState('')
  const [rosterError, setRosterError] = useState('')
  const [importing, setImporting] = useState(false)
  const [importCount, setImportCount] = useState<number | null>(null)

  function editPlayer(draft: PlayerDraft | null) {
    setPlayer(draft)
    setPlayerError('')
  }

  function submitPlayer(event: FormEvent) {
    event.preventDefault()
    if (!player) return
    const error = useCoachingStore.getState().savePlayer(player, player.tag)
    if (error) setPlayerError(error)
    else editPlayer(null)
  }

  function importRoster(text: string) {
    setRosterError('')
    setImportCount(null)
    try {
      const incoming = parseRoster(text)
      const { roster: before, mergeRoster } = useCoachingStore.getState()
      const error = mergeRoster(incoming)
      if (error) throw new Error(error)
      setImportCount(useCoachingStore.getState().roster.length - before.length)
      setRosterInput('')
    } catch (error) {
      setRosterError(error instanceof Error ? error.message : 'The roster could not be imported.')
    }
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if (file.size > MAX_ROSTER_BYTES) {
      setRosterError('Choose a roster file under 256 KB.')
      return
    }
    const { scopeVersion } = useTeamProfileStore.getState()
    setImporting(true)
    try {
      const text = await file.text()
      if (useTeamProfileStore.getState().scopeVersion === scopeVersion) importRoster(text)
    } catch {
      setRosterError('The roster file could not be read.')
    } finally {
      setImporting(false)
    }
  }

  return (
    <section className="space-y-2" aria-label="Roster">
      <Button type="button" size="sm" variant="secondary" onClick={() => editPlayer({ number: '', name: '', position: '' })}>
        <Plus size={14} /> Add player
      </Button>
      {player && (
        <form onSubmit={submitPlayer} className="space-y-2 rounded-md border border-border-subtle bg-surface-base p-2.5">
          <label className="grid gap-1 text-xs text-text-secondary">
            Player name
            <input className={fieldClass} required maxLength={120} value={player.name} onChange={(event) => setPlayer({ ...player, name: event.target.value })} />
          </label>
          <div className="grid grid-cols-[minmax(0,4rem)_minmax(0,1fr)] gap-2">
            <label className="grid gap-1 text-xs text-text-secondary">
              Jersey #
              <input className={fieldClass} inputMode="numeric" maxLength={3} value={player.number} onChange={(event) => setPlayer({ ...player, number: event.target.value.replace(/\D/g, '') })} />
            </label>
            <label className="grid gap-1 text-xs text-text-secondary">
              Position
              <input className={fieldClass} maxLength={MAX_POSITION_LENGTH} value={player.position ?? ''} onChange={(event) => setPlayer({ ...player, position: event.target.value })} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm">Save player</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => editPlayer(null)}>Cancel</Button>
          </div>
          {playerError && <p role="alert" className="text-xs text-error">{playerError}</p>}
        </form>
      )}
      {roster.length > 0 && (
        <ul className="max-h-56 divide-y divide-border-subtle overflow-auto rounded-md border border-border-subtle">
          {roster.map((entry) => (
            <li key={entry.tag} className="flex items-center justify-between gap-1 px-2 py-0.5">
              <button type="button" className="min-w-0 flex-1 rounded px-0.5 py-1 text-left text-xs text-text-primary hover:text-accent focus-visible:outline-accent" onClick={() => editPlayer(entry)}>
                <span className="block truncate" title={playerLabel(entry)}>{playerLabel(entry)}</span>
                {entry.position && <span className="block truncate text-[11px] text-text-secondary">{entry.position}</span>}
              </button>
              <IconButton type="button" size="sm" title="Remove from roster" aria-label={`Remove ${playerLabel(entry)} from roster`} onClick={() => {
                useCoachingStore.getState().removePlayer(entry.tag)
                if (player?.tag === entry.tag) editPlayer(null)
              }} className="shrink-0 hover:!text-error">
                <Trash2 size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <details className="rounded-md border border-border-subtle p-2.5">
        <summary className="cursor-pointer text-xs font-medium text-text-primary">Import roster</summary>
        <p className="mt-2 text-xs text-text-secondary">Use a CSV with Number, Name and optional Position columns, or paste one player per line.</p>
        <form onSubmit={(event) => { event.preventDefault(); importRoster(rosterInput) }} className="mt-2 space-y-2">
          <textarea
            className={`${fieldClass} block w-full resize-y`}
            rows={3}
            placeholder={'8 Marie Chen\n17 Luca Martin'}
            aria-label="Paste roster"
            value={rosterInput}
            onChange={(event) => setRosterInput(event.target.value)}
            maxLength={MAX_ROSTER_BYTES}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={!rosterInput.trim() || importing}>Import pasted roster</Button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-text-primary hover:bg-surface-sunken focus-within:ring-2 focus-within:ring-accent">
              <Upload size={14} /> Choose roster file
              <input
                type="file"
                accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values"
                className="sr-only"
                disabled={importing}
                onChange={(event) => void importFile(event)}
              />
            </label>
          </div>
        </form>
        {rosterError && <p role="alert" className="mt-2 text-xs text-error">{rosterError}</p>}
        {!rosterError && importCount !== null && <p role="status" className="mt-2 text-xs text-success">{importCount} added to roster</p>}
      </details>
    </section>
  )
}
