import { useRef } from 'react'
import { Snowflake } from 'lucide-react'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { annotationLabel } from './annotationLabel'
import { Button, Select } from '@/components/ui'
import { freezeFieldState, barStart } from '@/utils/timelineSnap'
import { PRESET_COLORS } from '@/stores/toolStore'
import { revealKind } from '@/export/reveal'
import { recolorKeepingAlpha } from '@/utils/surfaceShape'
import { recolorBroadcastGraphic } from '@/utils/annotationStyle'
import { parseDrawIn } from '@/utils/drawInInput'
import { setFrameFreeze } from '@/utils/freezeMarkers'
import { findFreezeCarrierAt } from '@/utils/freezeFrame'

interface AnnotationDetailsProps {
  annotation: Annotation
  onUpdate: (updates: Partial<Annotation>) => void
  onUpdateAnnotation: (id: string, updates: Partial<Annotation>) => void
  onDelete: () => void
}

export default function AnnotationDetails({ annotation, onUpdate, onUpdateAnnotation, onDelete }: AnnotationDetailsProps) {
  const { layers, annotations, syncFrames, saveState } = useDrawingStore()
  const fps = useVideoStore((s) => s.fps)
  const startOnFocusRef = useRef({ id: annotation.id, start: annotation.startTime })
  const freeze = freezeFieldState(annotations, annotation.startTime, fps)

  const handleAutoFreeze = () => {
    const carrier = findFreezeCarrierAt(annotations, annotation.startTime, fps)
    if (carrier) {
      onUpdateAnnotation(carrier.id, { freezeAuto: true })
      syncFrames([annotation.startTime])
    } else {
      syncFrames([annotation.startTime], { createFreeze: true })
    }
  }
  const fabricObj = annotation.object as fabric.Object | undefined

  // fabric types `shadow` as `Shadow | string | null`; only the object form
  // carries a mutable `color`.
  const recolorShadow = (obj: fabric.Object, color: string) => {
    const shadow = obj.shadow
    if (shadow && typeof shadow !== 'string') shadow.color = color
  }

  const handleColorChange = (color: string) => {
    if (!fabricObj) return
    saveState()
    if (recolorBroadcastGraphic(fabricObj, annotation.toolType, color)) {
      fabricObj.canvas?.requestRenderAll()
      return
    }
    if (fabricObj.type === 'group') {
      ;(fabricObj as fabric.Group).getObjects().forEach((obj) => {
        if (obj.stroke) obj.set('stroke', color)
        if (obj.fill && obj.fill !== 'transparent') obj.set('fill', typeof obj.fill === 'string' ? recolorKeepingAlpha(obj.fill, color) : color)
        recolorShadow(obj, color)
      })
    } else {
      if (fabricObj.stroke) fabricObj.set('stroke', color)
      if (fabricObj.fill && fabricObj.fill !== 'transparent' && fabricObj.type !== 'circle') fabricObj.set('fill', typeof fabricObj.fill === 'string' ? recolorKeepingAlpha(fabricObj.fill, color) : color)
      recolorShadow(fabricObj, color)
    }
    fabricObj.canvas?.renderAll()
  }

  const changingOpacity = useRef(false)
  const currentOpacity = annotation.baseOpacity ?? 1

  return (
    <div className="mt-2 p-3 bg-surface-sunken rounded-lg space-y-2">
      {/* Row 1: Type, timing, layer */}
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Type:</span>
          <span className="text-xs text-text-primary font-medium capitalize">{annotationLabel(annotation)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Start:</span>
          <input aria-label="Graphic start"
            type="number"
            step="0.1"
            value={annotation.startTime.toFixed(2)}
            onFocus={() => { startOnFocusRef.current = { id: annotation.id, start: annotation.startTime } }}
            onChange={(e) => onUpdate({ startTime: Math.max(0, parseFloat(e.target.value) || 0) })}
            onBlur={() => {
              const focused = startOnFocusRef.current
              if (focused.id !== annotation.id || annotation.startTime === focused.start) return
              // A typed start lands on its frame, so a freeze on that frame shows the drawing.
              const snapped = barStart(annotation, annotation.startTime, fps)
              if (snapped !== annotation.startTime) onUpdate({ startTime: snapped })
              if (snapped !== focused.start) syncFrames([focused.start, snapped])
            }}
            className="w-20 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">End:</span>
          <input aria-label="Graphic end"
            type="number"
            step="0.1"
            value={annotation.endTime.toFixed(2)}
            onChange={(e) => onUpdate({ endTime: Math.max(annotation.startTime + 0.1, parseFloat(e.target.value) || 0) })}
            className="w-20 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Layer:</span>
          <Select aria-label="Graphic layer"
            value={annotation.layer}
            onChange={(e) => onUpdate({ layer: parseInt(e.target.value) })}
            className="text-xs py-1"
          >
            {layers.map((layer) => (
              <option key={layer.id} value={layer.id}>{layer.name}</option>
            ))}
          </Select>
        </div>
        <div className="flex-1" />
        <Button onClick={onDelete} variant="danger" size="sm">
          Delete
        </Button>
      </div>

      {/* Composite graphics have several inks and contrasting text. */}
      <div className="flex items-center gap-4 flex-wrap">
        {annotation.toolType === 'tactical-play' ?
          <span className="text-xs text-text-tertiary">Edit movement in Graphics → Tactics</span> :
        ['lower-third', 'player-nameplate', 'teaching-caption', 'logo', 'route-comparison', 'passing-corridor', 'defensive-triangle'].includes(annotation.toolType) ?
          <span className="text-xs text-text-tertiary">Edit colors in Graphics</span> :
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Color:</span>
          <div className="flex items-center gap-1">
            {PRESET_COLORS.slice(0, 8).map((color) => (
              <button
                key={color} aria-label={`Use color ${color}`}
                onClick={() => handleColorChange(color)}
                className="w-4 h-4 rounded-sm transition-all hover:scale-125 flex-shrink-0"
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </div>}

        {annotation.toolType !== 'magnifier' && <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Opacity:</span>
          <input aria-label="Graphic opacity"
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={currentOpacity}
            onPointerDown={() => { saveState(); changingOpacity.current = true }}
            onLostPointerCapture={() => { changingOpacity.current = false }}
            onBlur={() => { changingOpacity.current = false }}
            onChange={(e) => {
              if (!changingOpacity.current) saveState()
              onUpdate({ baseOpacity: e.currentTarget.valueAsNumber })
            }}
            className="w-20 h-1 accent-[var(--color-accent)]"
          />
          <span className="text-xs text-text-disabled w-8">{Math.round(currentOpacity * 100)}%</span>
        </div>}

        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Fade In:</span>
          <input aria-label="Graphic fade in"
            type="number"
            step="0.05"
            min="0"
            max="2"
            value={(annotation.fadeIn ?? 0).toFixed(2)}
            onChange={(e) => onUpdate({ fadeIn: Math.max(0, parseFloat(e.target.value) || 0) })}
            className="w-16 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Fade Out:</span>
          <input aria-label="Graphic fade out"
            type="number"
            step="0.05"
            min="0"
            max="2"
            value={(annotation.fadeOut ?? 0).toFixed(2)}
            onChange={(e) => onUpdate({ fadeOut: Math.max(0, parseFloat(e.target.value) || 0) })}
            className="w-16 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
          />
        </div>
        {revealKind(annotation.toolType) !== 'none' && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-text-tertiary">Draw-on:</span>
            <input aria-label="Graphic draw-on"
              type="number"
              step="0.05"
              min="0"
              max="2"
              value={(annotation.drawIn ?? 0).toFixed(2)}
              onChange={(e) => onUpdate({ drawIn: parseDrawIn(e.target.value) })}
              className="w-16 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
            />
          </div>
        )}

        <div className="flex items-center gap-2">
          <Snowflake className="w-3 h-3 text-text-tertiary" />
          <span className="text-xs text-text-tertiary">Freeze:</span>
          <input aria-label="Graphic freeze"
            type="number"
            step="0.5"
            min="0"
            max="30"
            value={freeze.seconds.toFixed(1)}
            onChange={(e) => {
              const val = Math.min(30, Math.max(0, parseFloat(e.target.value) || 0))
              setFrameFreeze(annotation.startTime, val, fps, { auto: false, history: false })
            }}
            className="w-16 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
          />
          <span className="text-xs text-text-disabled">sec</span>
          {freeze.isAuto && <span className="text-xs text-text-tertiary">Auto</span>}
          {freeze.showAutoButton && (
            <Button onClick={handleAutoFreeze} variant="secondary" size="sm">
              Auto
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
