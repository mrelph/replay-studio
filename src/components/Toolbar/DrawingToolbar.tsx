import { useCallback, useEffect, useId, useReducer, useRef, useState, type Ref } from 'react'
import {
  MousePointer2, Pen, Minus, ArrowUpRight, Redo, Square, Circle, Type,
  Sun, ZoomIn, Undo2, Redo2, Trash2, Eraser, Bold, Italic, Underline, Plus,
  RectangleHorizontal, CircleDot, Pentagon, MessageSquareText, ChevronRight, X, Route, Hash,
  ArrowRightFromLine, Triangle, GitFork, type LucideIcon,
} from 'lucide-react'
import { useToolStore, PRESET_COLORS, STROKE_WIDTHS, type ToolType } from '@/stores/toolStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useGraphicsStore } from '@/stores/graphicsStore'
import { fabric } from '@/lib/fabric'
import { Modal, Button, Select } from '@/components/ui'
import { STAY_PRESETS, STAY_TOOL_TYPES, stayTiming, type StayPreset } from '@/utils/stayPreset'
import { getToolDefaults } from '@/utils/annotationDefaults'
import { useVideoStore } from '@/stores/videoStore'
import { restyleObject, STYLED_TOOL_TYPES, type AnnotationStyle } from '@/utils/annotationStyle'
import type { LineDash } from '@/utils/lineDash'
import { dashSelected } from '@/utils/dashSelected'
import { GRAPHICS_PRESETS, graphicsPreset, type GraphicsPresetId } from '@/utils/graphicsPresets'
import { badgeParts } from '@/utils/badgeGeometry'
import {
  applyTextFormat, ensureFontLoaded, isTextObject, readTextFormat, stepFontSize,
  FONT_FAMILIES, FONT_SIZES, type TextFormat,
} from '@/utils/textFormat'

const ANNOTATION_STYLES: { value: AnnotationStyle; label: string; title: string }[] = [
  { value: 'outline', label: 'Outline', title: 'Dark outline: readable on bright ice' },
  { value: 'glow', label: 'Glow', title: 'Soft glow in the shape colour' },
  { value: 'clean', label: 'Clean', title: 'No shadow' },
]

const LINE_DASHES: { value: LineDash; label: string; title: string }[] = [
  { value: 'solid', label: 'Solid', title: 'Solid lines, arrows and pen strokes (D)' },
  { value: 'dashed', label: 'Dashed', title: 'Dashed lines, arrows and pen strokes: a pass or a skating route (D)' },
]

const TOOL_GROUPS: { label: string; tools: { tool: ToolType; icon: LucideIcon; label: string; shortcut?: string }[] }[] = [
  { label: 'Selection', tools: [
    { tool: 'select', icon: MousePointer2, label: 'Select', shortcut: 'V' },
  ] },
  { label: 'Draw', tools: [
    { tool: 'pen', icon: Pen, label: 'Freehand', shortcut: 'P' },
    { tool: 'line', icon: Minus, label: 'Line', shortcut: 'Shift+L' },
    { tool: 'arrow', icon: ArrowUpRight, label: 'Arrow', shortcut: 'A' },
    { tool: 'arc-arrow', icon: Redo, label: 'Arc Arrow', shortcut: 'Shift+A' },
    { tool: 'pass', icon: Route, label: 'Passing Lane', shortcut: 'Shift+P' },
    { tool: 'erase', icon: Eraser, label: 'Eraser', shortcut: 'E' },
  ] },
  { label: 'Shapes and text', tools: [
    { tool: 'rectangle', icon: Square, label: 'Rectangle', shortcut: 'R' },
    { tool: 'circle', icon: Circle, label: 'Ellipse', shortcut: 'C' },
    { tool: 'text', icon: Type, label: 'Text', shortcut: 'T' },
  ] },
  { label: 'Field', tools: [
    { tool: 'ring', icon: CircleDot, label: 'Player Ring', shortcut: 'G' },
    { tool: 'badge', icon: Hash, label: 'Player Number', shortcut: 'Shift+B' },
    { tool: 'zone', icon: Pentagon, label: 'Zone', shortcut: 'Z' },
    { tool: 'callout', icon: MessageSquareText, label: 'Callout', shortcut: 'Shift+T' },
  ] },
  { label: 'Tactics', tools: [
    { tool: 'passing-corridor', icon: ArrowRightFromLine, label: 'Passing Corridor', shortcut: 'Shift+F' },
    { tool: 'defensive-triangle', icon: Triangle, label: 'Defensive Triangle', shortcut: 'Shift+D' },
    { tool: 'route-comparison', icon: GitFork, label: 'Route Comparison', shortcut: 'Shift+R' },
  ] },
  { label: 'Effects', tools: [
    { tool: 'spotlight', icon: Sun, label: 'Spotlight', shortcut: 'S' },
    { tool: 'magnifier', icon: ZoomIn, label: 'Zoom Lens', shortcut: 'Shift+M' },
  ] },
]

const RAIL_BUTTON = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-30 disabled:cursor-default'
const RAIL_IDLE = 'text-text-secondary enabled:hover:bg-surface-sunken enabled:hover:text-text-primary'
const SETTING_BUTTON = 'flex min-h-7 items-center justify-center rounded-md border border-transparent px-1.5 text-xs text-text-secondary hover:bg-surface-sunken hover:text-text-primary disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'

function SettingGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      <div aria-hidden="true" className="text-[11px] font-medium text-text-secondary">{label}</div>
      {children}
    </div>
  )
}

function SettingButton({ active, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      onMouseDown={keepFocus}
      aria-pressed={active}
      className={`${SETTING_BUTTON} ${active ? '!border-accent bg-accent-subtle !text-text-primary' : ''} ${className}`}
      {...props}
    />
  )
}

function SettingsPanel({ id, label, panelRef, onClose, children }: {
  id: string
  label: string
  panelRef: Ref<HTMLDivElement>
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div
      id={id}
      ref={panelRef}
      role="region"
      aria-label={label}
      className="chrome-reset scrollbar-narrow absolute left-full top-2 z-[60] ml-2 max-h-[calc(100%-1rem)] w-64 overflow-y-auto overscroll-contain rounded-xl border border-border-subtle bg-surface-elevated shadow-lg"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border-subtle bg-surface-elevated px-3 py-2">
        <h2 className="text-xs font-semibold">{label}</h2>
        <SettingButton aria-label={`Close ${label.toLowerCase()}`} onClick={onClose}><X className="h-3.5 w-3.5" /></SettingButton>
      </div>
      <div className="space-y-3 px-3 py-3">{children}</div>
    </div>
  )
}

const SELECTION_EVENTS = ['selection:created', 'selection:updated', 'selection:cleared', 'object:modified', 'object:removed']

/** Canvas selection, re-read whenever the selection or an object changes. */
function useCanvasSelection() {
  const canvas = useDrawingStore((s) => s.canvas)
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!canvas) return
    const onChange = () => refresh()
    SELECTION_EVENTS.forEach((event) => canvas.on(event, onChange))
    return () => SELECTION_EVENTS.forEach((event) => canvas.off(event, onChange))
  }, [canvas])
  return { selectedObjects: canvas?.getActiveObjects() ?? [], refresh }
}

// Keeps keyboard focus in the text being edited (a text box or a callout's label) when a toolbar setting is clicked.
const keepFocus = (e: React.MouseEvent) => e.preventDefault()

const COLOR_NAMES: Record<string, string> = {
  '#3DF3A6': 'Mint',
  '#9CBCE0': 'Glacier',
  '#FFB21A': 'Marigold',
  '#FF5F00': 'Orange',
  '#2569DA': 'Ice blue',
  '#F3F7FC': 'Frost',
  '#FF3B30': 'Red (1)',
  '#FF9500': 'Orange (2)',
  '#FFCC00': 'Yellow (3)',
  '#34C759': 'Green (4)',
  '#00C7BE': 'Teal (5)',
  '#007AFF': 'Blue (6)',
  '#AF52DE': 'Purple (7)',
  '#FF2D55': 'Pink (8)',
  '#FFFFFF': 'White (9)',
  '#1C1C1E': 'Black',
}

export default function DrawingToolbar() {
  const {
    currentTool, strokeColor, strokeWidth, annotationStyle, stayPreset, textFormat, lineDash, graphicsPresetId, teamColors, badgeNumber,
    setCurrentTool, setStrokeColor, setStrokeWidth, setAnnotationStyle, setStayPreset, setTextFormat, setLineDash,
    setGraphicsPreset, setTeamColor, setBadgeNumber,
  } = useToolStore()
  const { selectedObjects, refresh: refreshSelection } = useCanvasSelection()
  const { undo, redo, clearAnnotations, undoStack, redoStack, annotations } = useDrawingStore()
  const graphics = graphicsPreset(graphicsPresetId, teamColors)
  const selectedText = selectedObjects.filter(isTextObject)
  const selectedBadges = annotations.filter((annotation) => annotation.toolType === 'badge' && selectedObjects.includes(annotation.object))
  const showBadgeGroup = currentTool === 'badge' || selectedBadges.length > 0
  const shownNumber = badgeParts(selectedBadges[0]?.object)?.number.text ?? badgeNumber
  const showTextGroup = currentTool === 'text' || selectedText.length > 0
  // Show the selected text's own format; otherwise the format new text will get.
  const shownFormat = selectedText.length > 0 ? readTextFormat(selectedText[0]) : textFormat

  const changeTeamColor = (index: 0 | 1, color: string) => {
    setTeamColor(index, color)
    const [primary, accent] = useToolStore.getState().teamColors
    useGraphicsStore.setState(({ kit }) => ({ kit: { ...kit, primary, accent }, configured: true }))
  }

  const changeTextFormat = (changes: Partial<TextFormat>) => {
    setTextFormat(changes)
    if (selectedText.length === 0) return
    const { canvas, saveState } = useDrawingStore.getState()
    saveState()
    selectedText.forEach((text) => applyTextFormat(text, changes))
    canvas?.requestRenderAll()
    refreshSelection()
  }

  const changeFontFamily = async (fontFamily: string) => {
    await ensureFontLoaded(fontFamily)
    fabric.util.clearFabricFontCache(fontFamily)
    changeTextFormat({ fontFamily })
    // The dropdown took keyboard focus; hand it back to the text being typed.
    selectedText.find((text) => text.isEditing)?.hiddenTextarea?.focus()
  }
  const changeBadgeNumber = (number: string) => {
    if (!/^[0-9]{1,3}$/.test(number)) return
    setBadgeNumber(number)
    const changed = selectedBadges.flatMap(({ id, object }) => {
      const badge = badgeParts(object)
      return badge && badge.number.text !== number ? [{ id, object, label: badge.number }] : []
    })
    if (changed.length === 0) return
    const { canvas, saveState, updateAnnotation } = useDrawingStore.getState()
    saveState()
    changed.forEach(({ id, object, label }) => {
      label.set('text', number)
      object.dirty = true
      updateAnnotation(id, {})
    })
    canvas?.requestRenderAll()
    refreshSelection()
  }

  const chooseAnnotationStyle = (style: AnnotationStyle) => {
    setAnnotationStyle(style)
    const { canvas, annotations: all, saveState } = useDrawingStore.getState()
    if (!canvas) return
    const selected = new Set(canvas.getActiveObjects())
    const targets = all.filter((a) => selected.has(a.object) && STYLED_TOOL_TYPES.has(a.toolType))
    if (targets.length === 0) return
    saveState()
    targets.forEach((a) => restyleObject(a.object, a.toolType, style))
    canvas.requestRenderAll()
  }
  const chooseLineDash = (value: LineDash) => {
    setLineDash(value)
    dashSelected(useDrawingStore.getState(), value)
  }
  const chooseStayPreset = (preset: StayPreset) => {
    setStayPreset(preset)
    const { canvas, annotations: all, saveState, updateAnnotation } = useDrawingStore.getState()
    if (!canvas) return
    const selected = new Set(canvas.getActiveObjects())
    const targets = all.filter((a) => selected.has(a.object) && STAY_TOOL_TYPES.has(a.toolType))
    if (targets.length === 0) return
    const { duration, fps } = useVideoStore.getState()
    saveState()
    targets.forEach((a) => {
      updateAnnotation(a.id, stayTiming(preset, a.startTime, duration, fps, getToolDefaults(a.toolType)))
    })
  }
  const [showClearConfirm, setShowClearConfirm] = useState(false)

  const [panel, setPanel] = useState<'drawing' | 'text' | 'badge' | null>(null)
  const panelId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const settingsRef = useRef<HTMLDivElement>(null)
  const drawingTriggerRef = useRef<HTMLButtonElement>(null)
  const textTriggerRef = useRef<HTMLButtonElement>(null)
  const badgeTriggerRef = useRef<HTMLButtonElement>(null)
  const activeToolRef = useRef<HTMLButtonElement>(null)

  const closePanel = useCallback(() => {
    if (panelRef.current?.contains(document.activeElement)) {
      const trigger = panel === 'drawing' ? drawingTriggerRef : panel === 'text' ? textTriggerRef : badgeTriggerRef
      trigger.current?.focus()
    }
    setPanel(null)
  }, [panel])

  useEffect(() => {
    if ((panel === 'text' && !showTextGroup) || (panel === 'badge' && !showBadgeGroup)) setPanel(null)
  }, [panel, showTextGroup, showBadgeGroup])

  useEffect(() => {
    activeToolRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [currentTool])

  useEffect(() => {
    if (!panel) return
    const dismissOutside = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setPanel(null)
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      closePanel()
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    window.addEventListener('keydown', dismissOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true)
      window.removeEventListener('keydown', dismissOnEscape, true)
    }
  }, [closePanel, panel])

  const handleRailKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const { key, target } = event
    if (target instanceof HTMLSelectElement) event.stopPropagation()
    if (!(target instanceof HTMLButtonElement)) return
    if (key === ' ' || key === 'Enter') event.stopPropagation()
    if (panelRef.current?.contains(target) || (key !== 'ArrowDown' && key !== 'ArrowUp')) return
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
      .filter((button) => !panelRef.current?.contains(button))
    const index = buttons.indexOf(target)
    if (index === -1) return
    event.preventDefault()
    event.stopPropagation()
    const offset = key === 'ArrowDown' ? 1 : -1
    buttons[(index + offset + buttons.length) % buttons.length]?.focus()
  }

  return (
    <div
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation="vertical"
      className="chrome relative flex w-12 min-h-0 shrink-0 flex-col border-r border-border-subtle bg-surface-elevated"
      onKeyDown={handleRailKeyDown}
    >
      <div ref={settingsRef} className="flex shrink-0 flex-col items-center gap-0.5 border-b border-border-subtle py-1.5">
        <button
          ref={drawingTriggerRef}
          type="button"
          className={`${RAIL_BUTTON} gap-0.5 ${panel === 'drawing' ? 'bg-surface-sunken text-text-primary' : RAIL_IDLE}`}
          onMouseDown={keepFocus}
          onClick={() => panel === 'drawing' ? closePanel() : setPanel('drawing')}
          aria-label={`Drawing settings, current color ${COLOR_NAMES[strokeColor] || strokeColor}`}
          aria-expanded={panel === 'drawing'}
          aria-controls={panel === 'drawing' ? panelId : undefined}
          title="Drawing settings"
        >
          <span className="h-3.5 w-3.5 rounded-[4px] border border-border-strong" style={{ backgroundColor: strokeColor }} />
          <ChevronRight className="h-3 w-3" />
        </button>

        {panel === 'drawing' && (
          <SettingsPanel id={panelId} label="Drawing settings" panelRef={panelRef} onClose={closePanel}>
            <SettingGroup label="Graphics preset">
              <div className="grid grid-cols-3 gap-1">
                {(Object.keys(GRAPHICS_PRESETS) as GraphicsPresetId[]).map((id) => {
                  const preset = graphicsPreset(id, teamColors)
                  return (
                    <SettingButton
                      key={id}
                      active={id === graphicsPresetId}
                      onClick={() => setGraphicsPreset(id)}
                      className="flex-col gap-1 py-1.5"
                    >
                      {preset.label}
                      <span className="flex gap-0.5" aria-hidden="true">
                        {preset.colors.map((color, index) => <span key={index} className="h-1 w-2 rounded-full" style={{ backgroundColor: color }} />)}
                      </span>
                    </SettingButton>
                  )
                })}
              </div>
            </SettingGroup>

            {graphicsPresetId === 'team' && (
              <SettingGroup label="Team colors">
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input type="color" value={teamColors[0]} onChange={(event) => changeTeamColor(0, event.target.value)} className="h-7 w-7 rounded border border-border-subtle bg-surface-sunken" />
                    Primary
                  </label>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="color" value={teamColors[1]} onChange={(event) => changeTeamColor(1, event.target.value)} className="h-7 w-7 rounded border border-border-subtle bg-surface-sunken" />
                    Accent
                  </label>
                </div>
              </SettingGroup>
            )}

            <SettingGroup label="Color">
              <div className="grid grid-cols-5 gap-1.5">
                {[...new Set([...graphics.colors, ...PRESET_COLORS])].map((color) => (
                  <button
                    key={color}
                    type="button"
                    onMouseDown={keepFocus}
                    onClick={() => setStrokeColor(color)}
                    className={`h-6 rounded-md border transition-shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                      strokeColor === color ? 'border-surface-elevated ring-2 ring-accent' : 'border-border-strong hover:ring-1 hover:ring-text-primary'
                    }`}
                    style={{ backgroundColor: color }}
                    title={COLOR_NAMES[color] || color}
                    aria-label={COLOR_NAMES[color] || color}
                    aria-pressed={strokeColor === color}
                  />
                ))}
              </div>
            </SettingGroup>

            <SettingGroup label="Stroke width">
              <div className="grid grid-cols-6 gap-1">
                {STROKE_WIDTHS.map((width) => (
                  <SettingButton key={width} active={strokeWidth === width} onClick={() => setStrokeWidth(width)} title={`${width}px stroke`} aria-label={`${width}px stroke`}>
                    <span className="rounded-full bg-current" style={{ width: 16, height: Math.round(1 + width * 0.55) }} />
                  </SettingButton>
                ))}
              </div>
            </SettingGroup>

            <SettingGroup label="Style">
              <div className="grid grid-cols-3 gap-1">
                {ANNOTATION_STYLES.map(({ value, label, title }) => (
                  <SettingButton key={value} active={annotationStyle === value} onClick={() => chooseAnnotationStyle(value)} title={title}>{label}</SettingButton>
                ))}
              </div>
            </SettingGroup>

            <SettingGroup label="Line">
              <div className="grid grid-cols-2 gap-1">
                {LINE_DASHES.map(({ value, label, title }) => (
                  <SettingButton key={value} active={lineDash === value} onClick={() => chooseLineDash(value)} title={title}>{label}</SettingButton>
                ))}
              </div>
            </SettingGroup>

            <SettingGroup label="Duration">
              <div className="grid grid-cols-3 gap-1">
                {STAY_PRESETS.map(({ value, label }) => (
                  <SettingButton
                    key={value}
                    active={stayPreset === value}
                    onClick={() => chooseStayPreset(value)}
                    title={value === 'freeze' ? 'Show only on the frozen frame' : undefined}
                  >
                    {label}
                  </SettingButton>
                ))}
              </div>
            </SettingGroup>
          </SettingsPanel>
        )}

        {showTextGroup && (
          <button
            ref={textTriggerRef}
            type="button"
            className={`${RAIL_BUTTON} gap-0.5 ${panel === 'text' ? 'bg-surface-sunken text-text-primary' : RAIL_IDLE}`}
            onMouseDown={keepFocus}
            onClick={() => panel === 'text' ? closePanel() : setPanel('text')}
            aria-expanded={panel === 'text'}
            aria-controls={panel === 'text' ? panelId : undefined}
            aria-label="Text settings"
            title="Text settings"
          >
            <Type className="h-3.5 w-3.5" />
            <ChevronRight className="h-3 w-3" />
          </button>
        )}

        {panel === 'text' && showTextGroup && (
          <SettingsPanel id={panelId} label="Text settings" panelRef={panelRef} onClose={closePanel}>
            <SettingGroup label="Font">
              <Select
                value={shownFormat.fontFamily}
                onChange={(event) => void changeFontFamily(event.target.value)}
                className="w-full !py-1 !text-xs"
                style={{ fontFamily: shownFormat.fontFamily }}
                aria-label="Font"
              >
                {!FONT_FAMILIES.some((font) => font.value === shownFormat.fontFamily) && (
                  <option value={shownFormat.fontFamily}>{shownFormat.fontFamily}</option>
                )}
                {FONT_FAMILIES.map(({ label, value }) => (
                  <option key={value} value={value} style={{ fontFamily: value }}>{label}</option>
                ))}
              </Select>
            </SettingGroup>
            <div className="flex items-start gap-3">
              <SettingGroup label="Size">
                <div className="flex items-center">
                  <SettingButton
                    onClick={() => changeTextFormat({ fontSize: stepFontSize(shownFormat.fontSize, -1) })}
                    disabled={shownFormat.fontSize <= FONT_SIZES[0]}
                    title="Smaller text"
                    aria-label="Smaller text"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </SettingButton>
                  <span className="w-6 text-center text-xs tabular-nums" title="Text size">{shownFormat.fontSize}</span>
                  <SettingButton
                    onClick={() => changeTextFormat({ fontSize: stepFontSize(shownFormat.fontSize, 1) })}
                    disabled={shownFormat.fontSize >= FONT_SIZES[FONT_SIZES.length - 1]}
                    title="Larger text"
                    aria-label="Larger text"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </SettingButton>
                </div>
              </SettingGroup>
              <SettingGroup label="Format">
                <div className="flex gap-1">
                  <SettingButton active={shownFormat.bold} title="Bold" aria-label="Bold" onClick={() => changeTextFormat({ bold: !shownFormat.bold })}>
                    <Bold className="h-3.5 w-3.5" />
                  </SettingButton>
                  <SettingButton active={shownFormat.italic} title="Italic" aria-label="Italic" onClick={() => changeTextFormat({ italic: !shownFormat.italic })}>
                    <Italic className="h-3.5 w-3.5" />
                  </SettingButton>
                  <SettingButton active={shownFormat.underline} title="Underline" aria-label="Underline" onClick={() => changeTextFormat({ underline: !shownFormat.underline })}>
                    <Underline className="h-3.5 w-3.5" />
                  </SettingButton>
                  <SettingButton active={shownFormat.plate} title="Background plate" aria-label="Background plate" onClick={() => changeTextFormat({ plate: !shownFormat.plate })}>
                    <RectangleHorizontal className="h-3.5 w-3.5" fill="currentColor" fillOpacity={0.35} />
                  </SettingButton>
                </div>
              </SettingGroup>
            </div>
          </SettingsPanel>
        )}

        {showBadgeGroup && (
          <button
            ref={badgeTriggerRef}
            type="button"
            className={`${RAIL_BUTTON} gap-0.5 ${panel === 'badge' ? 'bg-surface-sunken text-text-primary' : RAIL_IDLE}`}
            onMouseDown={keepFocus}
            onClick={() => panel === 'badge' ? closePanel() : setPanel('badge')}
            aria-label={`Badge settings, player ${shownNumber}`}
            aria-expanded={panel === 'badge'}
            aria-controls={panel === 'badge' ? panelId : undefined}
            title="Badge settings"
          >
            <span className="text-xs font-semibold tabular-nums">{shownNumber}</span>
            <ChevronRight className="h-3 w-3" />
          </button>
        )}

        {panel === 'badge' && showBadgeGroup && (
          <SettingsPanel id={panelId} label="Badge settings" panelRef={panelRef} onClose={closePanel}>
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                const number = new FormData(event.currentTarget).get('number')
                if (typeof number === 'string') changeBadgeNumber(number)
              }}
            >
              <label className="block text-[11px] font-medium text-text-secondary" htmlFor={`${panelId}-number`}>Player number</label>
              <div className="flex items-center gap-2">
                <input
                  key={`${selectedBadges[0]?.id ?? 'new'}:${shownNumber}`}
                  id={`${panelId}-number`}
                  name="number"
                  defaultValue={shownNumber}
                  inputMode="numeric"
                  pattern="[0-9]{1,3}"
                  maxLength={3}
                  required
                  className="h-8 min-w-0 flex-1 rounded-md border border-border-subtle bg-surface-sunken px-2 text-sm tabular-nums focus:border-accent focus:outline-none"
                />
                <SettingButton type="submit">Set number</SettingButton>
              </div>
            </form>
          </SettingsPanel>
        )}
      </div>

      <div className="scrollbar-narrow min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable_both-edges]">
        {TOOL_GROUPS.map(({ label, tools }) => (
          <div key={label} role="group" aria-label={label} className="mx-1 flex flex-col items-center gap-0.5 border-b border-border-subtle py-1 last:border-b-0">
            {tools.map(({ tool, icon: Icon, label: toolLabel, shortcut }) => (
              <button
                key={tool}
                ref={currentTool === tool ? activeToolRef : undefined}
                type="button"
                className={`${RAIL_BUTTON} ${currentTool === tool ? 'bg-accent text-accent-text shadow-sm' : RAIL_IDLE}`}
                onClick={() => setCurrentTool(tool)}
                title={shortcut ? `${toolLabel} (${shortcut})` : toolLabel}
                aria-label={toolLabel}
                aria-pressed={currentTool === tool}
              >
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
        ))}
      </div>

      <div role="group" aria-label="Drawing history" className="flex shrink-0 flex-col items-center gap-0.5 border-t border-border-subtle py-1.5">
        <button type="button" onClick={undo} disabled={undoStack.length === 0} className={`${RAIL_BUTTON} ${RAIL_IDLE}`} title="Undo (Ctrl+Z)" aria-label="Undo">
          <Undo2 className="h-4 w-4" />
        </button>
        <button type="button" onClick={redo} disabled={redoStack.length === 0} className={`${RAIL_BUTTON} ${RAIL_IDLE}`} title="Redo (Ctrl+Y)" aria-label="Redo">
          <Redo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowClearConfirm(true)}
          disabled={annotations.length === 0}
          className={`${RAIL_BUTTON} text-text-secondary enabled:hover:bg-error-subtle enabled:hover:text-error`}
          title="Clear all annotations"
          aria-label="Clear all annotations"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      {/* Clear confirmation dialog */}
      {showClearConfirm && (
        <Modal open={true} title="Clear All Annotations" onClose={() => setShowClearConfirm(false)}>
          <div className="px-6 py-4">
            <p className="text-text-secondary text-sm mb-4">
              This will remove all {annotations.length} annotation{annotations.length !== 1 ? 's' : ''} from the canvas. You can undo this with Ctrl+Z.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setShowClearConfirm(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  clearAnnotations()
                  setShowClearConfirm(false)
                }}
              >
                Clear All
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
