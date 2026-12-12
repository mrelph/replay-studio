import { create } from 'zustand'

export const DEVELOPMENT_STORAGE = 'replay-studio-player-development'
export const OBJECTIVE_STATUSES = ['Planned', 'In progress', 'Achieved'] as const
export type ObjectiveStatus = typeof OBJECTIVE_STATUSES[number]

export interface ObjectiveUpdate {
  date: string
  status: ObjectiveStatus
  note: string
}

export interface DevelopmentObjective {
  id: string
  title: string
  updates: ObjectiveUpdate[]
}

export interface DevelopmentNote {
  id: string
  date: string
  game: string
  comments: string
}

export interface DevelopmentJournal {
  objectives: DevelopmentObjective[]
  notes: DevelopmentNote[]
}

export const EMPTY_JOURNAL: DevelopmentJournal = { objectives: [], notes: [] }

export function journalKey(scopeId: string, playerTag: string) {
  return JSON.stringify([scopeId, playerTag.toLowerCase()])
}

function readJournals(): Record<string, DevelopmentJournal> {
  try {
    const raw = JSON.parse(localStorage.getItem(DEVELOPMENT_STORAGE) ?? '{}') as Record<string, DevelopmentJournal>
    return Object.fromEntries(Object.entries(raw).filter(([key, journal]) => (
      key.startsWith('[') && journal && Array.isArray(journal.objectives) && Array.isArray(journal.notes)
    )))
  } catch {
    return {}
  }
}

interface JournalStore {
  journals: Record<string, DevelopmentJournal>
  addNote: (key: string, comments: string, game: string) => boolean
  addObjective: (key: string, title: string) => boolean
  updateObjective: (key: string, id: string, status: ObjectiveStatus, note: string) => boolean
}

export const useDevelopmentStore = create<JournalStore>((set, get) => {
  function save(key: string, update: (journal: DevelopmentJournal) => DevelopmentJournal) {
    const { journals } = get()
    const next = { ...journals, [key]: update(journals[key] ?? EMPTY_JOURNAL) }
    try {
      localStorage.setItem(DEVELOPMENT_STORAGE, JSON.stringify(next))
      set({ journals: next })
      return true
    } catch {
      return false
    }
  }

  return {
    journals: readJournals(),
    addNote: (key, comments, game) => save(key, (journal) => ({
      ...journal,
      notes: [{ id: crypto.randomUUID(), date: new Date().toISOString(), game, comments: comments.trim() }, ...journal.notes],
    })),
    addObjective: (key, title) => save(key, (journal) => ({
      ...journal,
      objectives: [...journal.objectives, {
        id: crypto.randomUUID(),
        title: title.trim(),
        updates: [{ date: new Date().toISOString(), status: 'Planned', note: '' }],
      }],
    })),
    updateObjective: (key, id, status, note) => save(key, (journal) => ({
      ...journal,
      objectives: journal.objectives.map((objective) => objective.id === id ? {
        ...objective,
        updates: [...objective.updates, { date: new Date().toISOString(), status, note: note.trim() }],
      } : objective),
    })),
  }
})
