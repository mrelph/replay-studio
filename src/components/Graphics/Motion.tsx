import { useRef } from 'react'
import { ListOrdered } from 'lucide-react'
import { Button, Kbd, toast } from '@/components/ui'
import { supportsPulse } from '@/export/annotationMotion'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { useShortcutKeyLabel } from '@/stores/shortcutsStore'
import { getToolDefaults } from '@/utils/annotationDefaults'
import { sequenceDrawings } from '@/utils/freezeSequence'
import { staggerFrameTime, staggerSelectedFrame } from '@/utils/staggerReveal'

const DRAW_ON_TOOLS = new Set(['arrow', 'arc-arrow', 'pass', 'route-comparison'])

function LightingSlider({ label, value, onChange }: { label: string; value: number; onChange: (value: number, history: boolean) => void }) {
  const gesture = useRef<'ready' | 'saved' | null>(null)
  const percent = Math.round(value * 100)
  const endGesture = () => { gesture.current = null }
  return (
    <label className="grid min-w-0 gap-1 text-xs text-text-secondary">
      <span className="flex items-center justify-between gap-1">
        <span>{label}</span>
        <span aria-hidden="true" className="tabular-nums">{percent}%</span>
      </span>
      <input
        aria-label={label}
        aria-valuetext={`${percent}%`}
        className="w-full min-w-0 accent-accent"
        type="range"
        min={0}
        max={100}
        value={percent}
        onPointerDown={() => { gesture.current = 'ready' }}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onBlur={endGesture}
        onKeyDown={endGesture}
        onChange={(event) => {
          onChange(event.currentTarget.valueAsNumber / 100, gesture.current !== 'saved')
          if (gesture.current === 'ready') gesture.current = 'saved'
        }}
      />
    </label>
  )
}

export default function Motion() {
  const annotations = useDrawingStore((state) => state.annotations)
  const selectedId = useDrawingStore((state) => state.selectedAnnotationId)
  const update = useDrawingStore((state) => state.updateAnnotation)
  const time = useVideoStore((state) => state.currentTime)
  const fps = useVideoStore((state) => state.fps)
  const shortcut = useShortcutKeyLabel('edit.staggerReveal')
  const selected = annotations.find((annotation) => annotation.id === selectedId)
  const frame = staggerFrameTime(annotations, selectedId, time)
  const canStagger = sequenceDrawings(annotations, frame, fps).length > 1
  const lighting = selected?.spotlightLighting ?? { dim: 0, glow: 0.78 }
  const canPulse = supportsPulse(selected?.toolType)
  const canDrawOn = selected !== undefined && DRAW_ON_TOOLS.has(selected.toolType)

  return (
    <div className="grid gap-3">
      <Button
        variant="secondary"
        size="sm"
        disabled={!canStagger}
        className="w-full justify-start"
        title={canStagger ? 'Reveal graphics in order on this frame' : 'Requires two graphics on the same frame'}
        onClick={() => {
          if (staggerSelectedFrame()) toast('success', 'Staggered reveal ready')
        }}
      >
        <ListOrdered size={15} aria-hidden="true" />
        Stagger reveal
        {shortcut && <Kbd className="ml-auto">{shortcut}</Kbd>}
      </Button>
      {!canPulse && !canDrawOn && (
        <p className="text-xs text-text-tertiary">Select a player ring, spotlight, arrow, pass lane, or route comparison to edit its motion.</p>
      )}
      {selected && canPulse && (
        <label className="flex items-center gap-2 text-xs text-text-secondary">
          <input type="checkbox" checked={selected.pulse === true} onChange={(event) => update(selected.id, { pulse: event.currentTarget.checked }, { history: true })} />
          Pulse on reveal
        </label>
      )}
      {selected?.toolType === 'spotlight' && (
        <div key={selected.id} className="grid gap-2">
          <LightingSlider label="Background dimming" value={lighting.dim} onChange={(dim, history) => update(selected.id, { spotlightLighting: { ...lighting, dim } }, { history })} />
          <LightingSlider label="Glow" value={lighting.glow} onChange={(glow, history) => update(selected.id, { spotlightLighting: { ...lighting, glow } }, { history })} />
        </div>
      )}
      {selected && canDrawOn && (
        <label className="flex items-center gap-2 text-xs text-text-secondary">
          <input
            type="checkbox"
            checked={(selected.drawIn ?? 0) > 0}
            onChange={(event) => update(selected.id, { drawIn: event.currentTarget.checked ? getToolDefaults(selected.toolType).drawIn : 0 }, { history: true })}
          />
          Draw on
        </label>
      )}
    </div>
  )
}
