import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { emptyTitle, parseGraphicTitle, type GraphicTitle } from '@/utils/titleGraphics'

interface TitleTemplate { id: string; name: string; title: GraphicTitle }

export const STARTER_TITLE_TEMPLATES: readonly TitleTemplate[] = [
  { id: 'starter-review', name: 'Play review', title: { ...emptyTitle('lower-third'), text: 'Play review' } },
  { id: 'starter-matchup', name: 'Matchup', title: { ...emptyTitle('lower-third'), text: 'Home vs. Away' } },
  { id: 'starter-player', name: 'Player spotlight', title: { ...emptyTitle('player-nameplate') } },
  { id: 'starter-lane', name: 'Teaching cue', title: { ...emptyTitle('teaching-caption'), text: 'Close the passing lane.' } },
]

interface TitleTemplateState {
  templates: TitleTemplate[]
  saveTemplate: (id: string, name: string, title: GraphicTitle) => string | undefined
  removeTemplate: (id: string) => void
}

export const MAX_TEMPLATE_NAME = 56
const MAX_TEMPLATES = 40

function readTemplates(raw: unknown): TitleTemplate[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  return raw.flatMap((entry): TitleTemplate[] => {
    if (!entry || typeof entry !== 'object') return []
    const { id, name, title } = entry as Partial<TitleTemplate>
    const value = parseGraphicTitle(title)
    if (!value?.text || typeof id !== 'string' || !id || ids.has(id) || typeof name !== 'string' || !name.trim()) return []
    ids.add(id)
    return [{ id, name: name.trim().slice(0, MAX_TEMPLATE_NAME), title: value }]
  }).slice(0, MAX_TEMPLATES)
}

export const useTitleTemplateStore = create<TitleTemplateState>()(persist(
  (set, get) => ({
    templates: [],
    saveTemplate: (id, name, draft) => {
      const title = parseGraphicTitle(draft)
      const label = name.trim().slice(0, MAX_TEMPLATE_NAME)
      const { templates } = get()
      if (!label || !title?.text) return 'Enter a template name and title text.'
      if (templates.length >= MAX_TEMPLATES) return `Save up to ${MAX_TEMPLATES} title templates.`
      if (templates.some((template) => template.name.toLowerCase() === label.toLowerCase())) return 'A saved template already uses that name.'
      set({ templates: [...templates, { id, name: label, title }] })
    },
    removeTemplate: (id) => set(({ templates }) => ({ templates: templates.filter((template) => template.id !== id) })),
  }),
  {
    name: 'replay-studio-title-templates',
    partialize: ({ templates }) => ({ templates }),
    merge: (saved, current) => ({
      ...current,
      templates: readTemplates((saved as Partial<TitleTemplateState> | undefined)?.templates),
    }),
  },
))
