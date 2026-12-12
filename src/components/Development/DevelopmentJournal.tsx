import { useState } from 'react'
import { CheckCircle2, NotebookPen, Plus, Target } from 'lucide-react'
import { Badge, Button, Select, toast } from '@/components/ui'
import type { SeasonGame } from '@/types/season'
import { gameLabel, type CoachingEntry } from './developmentModel'
import { OBJECTIVE_STATUSES, useDevelopmentStore, type DevelopmentJournal as Journal, type DevelopmentObjective, type ObjectiveStatus } from './developmentStore'

const inputClass = 'w-full rounded-md border border-border bg-surface-sunken px-2.5 py-2 text-sm text-text-primary placeholder:text-text-tertiary'

function Objective({ objective, journalId }: { objective: DevelopmentObjective; journalId: string }) {
  const current = objective.updates[objective.updates.length - 1]
  const [status, setStatus] = useState<ObjectiveStatus>(current.status)
  const [note, setNote] = useState('')
  const updateObjective = useDevelopmentStore((state) => state.updateObjective)
  return (
    <li className="rounded-md border border-border-subtle bg-surface-sunken p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-medium text-text-primary">{objective.title}</p>
        <Badge variant={current.status === 'Achieved' ? 'success' : 'accent'}>{current.status}</Badge>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-text-secondary hover:text-text-primary">Progress updates ({objective.updates.length})</summary>
        <ol className="mt-2 space-y-1.5 border-l border-border pl-2.5 text-xs text-text-secondary">
          {[...objective.updates].reverse().map((entry, index) => (
            <li key={`${entry.date}-${index}`}>
              {[entry.date.slice(0, 10), entry.status].join(' · ')}
              {entry.note && <p className="whitespace-pre-wrap break-words text-text-primary">{entry.note}</p>}
            </li>
          ))}
        </ol>
        <form className="mt-3 space-y-2" onSubmit={(event) => {
          event.preventDefault()
          if (updateObjective(journalId, objective.id, status, note)) setNote('')
          else toast('error', 'Could not save the progress update')
        }}>
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label={`Progress status for ${objective.title}`} value={status} onChange={(event) => setStatus(event.target.value as ObjectiveStatus)}>
              {OBJECTIVE_STATUSES.map((value) => <option key={value}>{value}</option>)}
            </Select>
            <input aria-label={`Progress note for ${objective.title}`} className={`${inputClass} min-w-40 flex-1`} value={note} maxLength={1000} placeholder="Progress note" onChange={(event) => setNote(event.target.value)} />
          </div>
          <Button size="sm" type="submit" variant="secondary" disabled={status === current.status && !note.trim()}>
            <CheckCircle2 size={14} /> Save update
          </Button>
        </form>
      </details>
    </li>
  )
}

export default function DevelopmentJournal({ journal, journalId, games, history }: {
  journal: Journal
  journalId: string
  games: SeasonGame[]
  history: CoachingEntry[]
}) {
  const [objective, setObjective] = useState('')
  const [comments, setComments] = useState('')
  const [gameId, setGameId] = useState('')
  const addNote = useDevelopmentStore((state) => state.addNote)
  const addObjective = useDevelopmentStore((state) => state.addObjective)
  const entries = [...journal.notes.map((note) => ({ ...note, objectives: '', key: `note-${note.id}` })), ...history.map((entry) => ({ ...entry, key: `game-${entry.id}` }))]
    .sort((a, b) => b.date.localeCompare(a.date))

  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <section className="min-w-0 rounded-lg border border-border bg-surface-base p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><Target size={16} className="text-accent" /> Season objectives</h3>
        {journal.objectives.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {journal.objectives.map((item) => <Objective key={item.id} objective={item} journalId={journalId} />)}
          </ul>
        ) : <p className="mt-2 text-sm text-text-secondary">Add an objective to record progress through the season.</p>}
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault()
          if (!objective.trim()) return
          if (addObjective(journalId, objective)) setObjective('')
          else toast('error', 'Could not save the objective')
        }}>
          <input aria-label="Season objective" className={`${inputClass} min-w-40 flex-1`} placeholder="New season objective" maxLength={200} value={objective} onChange={(event) => setObjective(event.target.value)} />
          <Button size="sm" type="submit" variant="secondary" disabled={!objective.trim()}><Plus size={14} /> Add objective</Button>
        </form>
      </section>
      <section className="min-w-0 rounded-lg border border-border bg-surface-base p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text-primary"><NotebookPen size={16} className="text-accent" /> Coaching history</h3>
        <form className="mt-3 space-y-2" onSubmit={(event) => {
          event.preventDefault()
          if (!comments.trim()) return
          const game = games.find(({ id }) => id === gameId)
          if (addNote(journalId, comments, game ? [game.date, gameLabel(game)].filter(Boolean).join(' · ') : '')) {
            setComments('')
          } else toast('error', 'Could not save the coaching note')
        }}>
          <textarea aria-label="Coaching note" className={inputClass} rows={2} placeholder="Add a coaching note" value={comments} maxLength={2000} onChange={(event) => setComments(event.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Game for coaching note" className="min-w-0 flex-1" value={gameId} onChange={(event) => setGameId(event.target.value)}>
              <option value="">Season note</option>
              {games.map((game) => <option value={game.id} key={game.id}>{[game.date, gameLabel(game)].filter(Boolean).join(' · ')}</option>)}
            </Select>
            <Button type="submit" size="sm" variant="secondary" disabled={!comments.trim()}><Plus size={14} /> Add note</Button>
          </div>
        </form>
        {entries.length > 0 && (
          <ol className="mt-3 divide-y divide-border-subtle">
            {entries.map(({ key, date, game, comments, objectives }) => (
              <li key={key} className="min-w-0 py-2">
                <p className="break-words text-xs font-medium text-text-secondary">{[date.slice(0, 10), game].filter(Boolean).join(' · ') || 'Undated game'}</p>
                {comments && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text-primary">{comments}</p>}
                {objectives && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text-primary"><strong>Game objectives</strong> {objectives}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
