import { useEffect, useId, useReducer, useState, type FormEvent } from 'react'
import { Captions, Contact, ImageIcon, Layers, Plus, RectangleHorizontal, Trash2 } from 'lucide-react'
import { Button, Select } from '@/components/ui'
import { useCoachingStore } from '@/stores/coachingStore'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useGraphicsStore } from '@/stores/graphicsStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import { MAX_TEMPLATE_NAME, STARTER_TITLE_TEMPLATES, useTitleTemplateStore } from '@/stores/titleTemplateStore'
import { playerLabel } from '@/utils/rosterImport'
import { commitTitle } from '@/utils/titleCommands'
import {
  CAPTION_TEXT_LIMIT, TITLE_DETAIL_LIMIT, TITLE_KINDS, TITLE_LABELS, TITLE_TEXT_LIMIT,
  emptyTitle, parseGraphicTitle, readGraphicTitle, titleLogoSource, type GraphicTitle, type TitleKind,
} from '@/utils/titleGraphics'

const SELECTION_EVENTS = ['selection:created', 'selection:updated', 'selection:cleared']
const TYPE_ICONS = {
  'lower-third': RectangleHorizontal,
  'player-nameplate': Contact,
  'teaching-caption': Captions,
  logo: ImageIcon,
}
const INPUT = 'w-full min-w-0 rounded-md border border-border bg-surface-sunken px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent'
const SELECT = '!px-2.5 !py-1.5 !text-xs'

export default function Titles() {
  const canvas = useDrawingStore((s) => s.canvas)
  const annotations = useDrawingStore((s) => s.annotations)
  const scopeVersion = useTeamProfileStore((s) => s.scopeVersion)
  const [, refreshSelection] = useReducer((version: number) => version + 1, 0)

  useEffect(() => {
    if (!canvas) return
    SELECTION_EVENTS.forEach((event) => canvas.on(event, refreshSelection))
    return () => SELECTION_EVENTS.forEach((event) => canvas.off(event, refreshSelection))
  }, [canvas])

  const activeObject = canvas?.getActiveObject()
  const content = readGraphicTitle(activeObject)
  const selected = content && annotations.find((annotation) => annotation.object === activeObject)
  return <TitleEditor key={`${scopeVersion}-${selected?.id ?? 'insert'}`} content={selected ? content : undefined} selected={selected || undefined} />
}

function TitleEditor({ content, selected }: { content?: GraphicTitle; selected?: Annotation }) {
  const kit = useGraphicsStore((s) => s.kit)
  const canPlace = useDrawingStore((s) => Boolean(s.canvas) && !s.isRestoring)
  const roster = useCoachingStore((s) => s.roster)
  const team = useTeamProfileStore((s) => s.active)
  const templates = useTitleTemplateStore((s) => s.templates)
  const [draft, setDraft] = useState<GraphicTitle>(() => content ?? emptyTitle('lower-third'))
  const [templateId, setTemplateId] = useState('')
  const [namingTemplate, setNamingTemplate] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const templateNameId = useId()
  const errorId = useId()
  const sourceObject = selected?.object

  useEffect(() => {
    const replacement = readGraphicTitle(sourceObject)
    if (replacement) setDraft(replacement)
  }, [sourceObject])

  const { kind, text, detail, number } = draft
  const isPlayer = kind === 'player-nameplate'
  const isCaption = kind === 'teaching-caption'
  const isLogo = kind === 'logo'
  const previousLogo = selected && isLogo ? titleLogoSource(selected.object) : ''
  const availableTemplates = (selected ? templates.filter((entry) => entry.title.kind === kind) : templates)
  const starterTemplates = (selected ? STARTER_TITLE_TEMPLATES.filter((entry) => entry.title.kind === kind) : STARTER_TITLE_TEMPLATES)
  const canSubmit = canPlace && !busy && (isLogo ? Boolean(kit.logo && previousLogo !== kit.logo) : Boolean(text.trim()))
  const rosterValue = roster.find((player) => player.name === text && player.number === number)?.tag ?? ''

  function changeDraft(next: GraphicTitle) {
    setDraft(next)
    setError('')
  }

  function changeKind(next: TitleKind) {
    changeDraft(emptyTitle(next))
    setTemplateId('')
    setNamingTemplate(false)
  }

  function chooseTemplate(id: string) {
    setTemplateId(id)
    const template = [...templates, ...STARTER_TITLE_TEMPLATES].find((entry) => entry.id === id)
    if (!template) return
    if (id === 'starter-matchup' && team) {
      const text = [team.name, team.opponent].filter(Boolean).join(' vs. ').slice(0, TITLE_TEXT_LIMIT)
      changeDraft({ ...template.title, text, detail: team.season })
    } else {
      changeDraft(template.title)
    }
  }

  function saveTemplate() {
    const id = crypto.randomUUID()
    const error = useTitleTemplateStore.getState().saveTemplate(id, templateName, draft)
    if (error) {
      setError(error)
    } else {
      setTemplateId(id)
      setNamingTemplate(false)
      setTemplateName('')
      setError('')
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const title = parseGraphicTitle(draft)
    if (!title || !canSubmit) return
    setError('')
    setBusy(true)
    try {
      await commitTitle(title, kit, selected)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The graphic could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="space-y-3 text-xs"
      aria-label={selected ? 'Edit graphic' : 'Add graphic'}
      aria-describedby={error ? errorId : undefined}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLSelectElement) event.stopPropagation()
        if (event.target instanceof HTMLInputElement && event.target.id === templateNameId && event.key === 'Enter') {
          event.preventDefault()
          saveTemplate()
        }
      }}
    >
      {selected ? (
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-text-primary">{TITLE_LABELS[kind]}</h3>
          <Button type="button" size="sm" variant="ghost" onClick={() => useDrawingStore.getState().selectAnnotation(null)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New graphic
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Graphic type">
          {TITLE_KINDS.map((type) => {
            const Icon = TYPE_ICONS[type]
            return (
              <Button
                key={type}
                type="button"
                size="sm"
                variant="secondary"
                aria-pressed={type === kind}
                className={`!justify-start !px-2 !py-2 ${type === kind ? '!border-accent !bg-accent-subtle' : ''}`}
                onClick={() => { if (type !== kind) changeKind(type) }}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="text-left leading-tight">{TITLE_LABELS[type]}</span>
              </Button>
            )
          })}
        </div>
      )}

      {isLogo ? (
        <div className="flex items-center gap-3 rounded-md border border-border-subtle bg-surface-sunken p-2.5">
          {kit.logo || previousLogo ? (
            <img className="h-10 w-12 shrink-0 object-contain" src={kit.logo || previousLogo} alt="Team logo" />
          ) : <ImageIcon className="h-6 w-6 shrink-0 text-text-secondary" aria-hidden="true" />}
          <p className="text-text-secondary">
            {selected
              ? kit.logo && kit.logo !== previousLogo ? 'Replace this graphic with the current team logo.' : 'Choose a different logo in Look to replace this one.'
              : kit.logo ? 'Places your team logo in the top-right corner.' : 'Choose a team logo in Look.'}
          </p>
        </div>
      ) : (
        <>
          <label className="block space-y-1">
            <span className="font-medium text-text-secondary">Title template</span>
            <Select fullWidth className={SELECT} value={templateId} onChange={(event) => chooseTemplate(event.target.value)}>
              <option value="">Choose a template</option>
              {starterTemplates.length > 0 && (
                <optgroup label="Starter templates">
                  {starterTemplates.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </optgroup>
              )}
              {availableTemplates.length > 0 && (
                <optgroup label={team ? 'Team templates' : 'Saved templates'}>
                  {availableTemplates.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </optgroup>
              )}
            </Select>
          </label>

          {isPlayer && roster.length > 0 && (
            <label className="block space-y-1">
              <span className="font-medium text-text-secondary">Roster</span>
              <Select
                fullWidth
                className={SELECT}
                value={rosterValue}
                onChange={(event) => {
                  const player = roster.find((entry) => entry.tag === event.target.value)
                  if (player) changeDraft({ ...draft, text: player.name, number: player.number, detail: player.position ?? '' })
                }}
              >
                <option value="">Choose a player</option>
                {roster.map((player) => <option key={player.tag} value={player.tag}>{playerLabel(player)}</option>)}
              </Select>
            </label>
          )}

          <label className="block space-y-1">
            <span className="font-medium text-text-secondary">{isCaption ? 'Caption' : isPlayer ? 'Player name' : 'Headline'}</span>
            {isCaption ? (
              <textarea className={`${INPUT} resize-y`} rows={3} value={text} maxLength={CAPTION_TEXT_LIMIT} onChange={(event) => changeDraft({ ...draft, text: event.target.value })} />
            ) : (
              <input className={INPUT} value={text} maxLength={TITLE_TEXT_LIMIT} onChange={(event) => changeDraft({ ...draft, text: event.target.value })} />
            )}
          </label>
          {!isCaption && (
            <div className={isPlayer ? 'grid grid-cols-[4rem_minmax(0,1fr)] gap-2' : ''}>
              {isPlayer && (
                <label className="block min-w-0 space-y-1">
                  <span className="font-medium text-text-secondary">Jersey #</span>
                  <input className={INPUT} inputMode="numeric" value={number} maxLength={3} onChange={(event) => changeDraft({ ...draft, number: event.target.value.replace(/\D/g, '') })} />
                </label>
              )}
              <label className="block min-w-0 space-y-1">
                <span className="font-medium text-text-secondary">{isPlayer ? 'Position' : 'Subtitle'}</span>
                <input className={INPUT} value={detail} maxLength={TITLE_DETAIL_LIMIT} onChange={(event) => changeDraft({ ...draft, detail: event.target.value })} />
              </label>
            </div>
          )}
        </>
      )}

      <Button type="submit" size="sm" className="w-full !py-2" disabled={!canSubmit}>
        {busy ? 'Saving…' : selected ? isLogo ? 'Replace logo' : 'Update graphic' : 'Add at playhead'}
      </Button>

      {!isLogo && (
        namingTemplate ? (
          <div className="space-y-1">
            <label htmlFor={templateNameId} className="font-medium text-text-secondary">Template name</label>
            <div className="flex gap-1.5">
              <input id={templateNameId} className={INPUT} value={templateName} maxLength={MAX_TEMPLATE_NAME} onChange={(event) => setTemplateName(event.target.value)} />
              <Button type="button" size="sm" variant="secondary" disabled={!templateName.trim() || !text.trim()} onClick={saveTemplate}>Save</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setNamingTemplate(false); setError('') }}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-between gap-1">
            <Button type="button" size="sm" variant="ghost" disabled={!text.trim()} onClick={() => setNamingTemplate(true)}>
              <Layers className="h-3.5 w-3.5" aria-hidden="true" /> Save as template
            </Button>
            {availableTemplates.some((entry) => entry.id === templateId) && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => { useTitleTemplateStore.getState().removeTemplate(templateId); setTemplateId('') }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove template
              </Button>
            )}
          </div>
        )
      )}
      {error && <p id={errorId} role="alert" className="text-error">{error}</p>}
    </form>
  )
}
