import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { emptyTitle, parseGraphicTitle, type GraphicTitle } from '@/utils/titleGraphics'

export interface TitleTemplate { id: string; name: string; title: GraphicTitle }

export const STARTER_TITLE_TEMPLATES: readonly TitleTemplate[] = [
  { id: 'starter-review', name: 'Play review', title: { ...emptyTitle('lower-third'), text: 'Play review' } },
  { id: 'starter-matchup', name: 'Matchup', title: { ...emptyTitle('lower-third'), text: 'Home vs. Away' } },
  { id: 'starter-player', name: 'Player spotlight', title: { ...emptyTitle('player-nameplate') } },
  { id: 'starter-lane', name: 'Teaching cue', title: { ...emptyTitle('teaching-caption'), text: 'Close the passing lane.' } },
]

interface TitleTemplateState {
  templates: TitleTemplate[]
  personal?: TitleTemplate[]
  setTeamScope: (scope?: { templates: TitleTemplate[]; onChange: (templates: TitleTemplate[]) => void }) => void
  saveTemplate: (id: string, name: string, title: GraphicTitle) => string | undefined
  removeTemplate: (id: string) => void
}

export const MAX_TEMPLATE_NAME = 56
const MAX_TEMPLATES = 40

export function readTitleTemplates(raw: unknown): TitleTemplate[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  return raw.flatMap((entry): TitleTemplate[] => {
    if (!entry || typeof entry !== 'object') return []
    const { id, name, title } = entry as Partial<TitleTemplate>
    const value = parseGraphicTitle(title)
    if (!value?.text || typeof id !== 'string' || !id || id.length > 100 || ids.has(id) ||
      STARTER_TITLE_TEMPLATES.some((entry) => entry.id === id) || typeof name !== 'string' || !name.trim()) return []
    ids.add(id)
    return [{ id, name: name.trim().slice(0, MAX_TEMPLATE_NAME), title: value }]
  }).slice(0, MAX_TEMPLATES)
}

export const useTitleTemplateStore = create<TitleTemplateState>()(persist(
  (set, get) => {
    let onTeamChange: ((templates: TitleTemplate[]) => void) | undefined
    function update(templates: TitleTemplate[]) {
      set({ templates })
      onTeamChange?.(templates)
    }
    return {
      templates: [],
      setTeamScope: (scope) => {
        const { templates, personal } = get()
        onTeamChange = scope?.onChange
        if (scope) set({ templates: scope.templates, personal: personal ?? templates })
        else if (personal) set({ templates: personal, personal: undefined })
      },
      saveTemplate: (id, name, draft) => {
        const title = parseGraphicTitle(draft)
        const label = name.trim().slice(0, MAX_TEMPLATE_NAME)
        const { templates } = get()
        if (!label || !title?.text) return 'Enter a template name and title text.'
        if (templates.length >= MAX_TEMPLATES) return `Save up to ${MAX_TEMPLATES} title templates.`
        if (templates.some((template) => template.name.toLowerCase() === label.toLowerCase())) return 'A saved template already uses that name.'
        update([...templates, { id, name: label, title }])
      },
      removeTemplate: (id) => update(get().templates.filter((template) => template.id !== id)),
    }
  },
  {
    name: 'replay-studio-title-templates',
    partialize: ({ personal, templates }) => ({ templates: personal ?? templates }),
    merge: (saved, current) => ({
      ...current,
      templates: readTitleTemplates((saved as Partial<TitleTemplateState> | undefined)?.templates),
    }),
  },
))
