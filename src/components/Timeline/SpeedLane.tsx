import { useEffect, useRef, useState } from 'react'
import { useSpeedStore } from '@/stores/speedStore'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { Button } from '@/components/ui'
import { SPEED_CHIPS, formatSpeed, type SpeedRegion } from '@/utils/speedRegions'
import { dragSpeedRegion, rampFraction } from '@/utils/speedLane'
import { timelineRange, timelineTimeAt, type TimelineViewport } from '@/utils/timelineViewport'

type Edge = 'move' | 'start' | 'end'

interface Drag {
  edge: Edge
  origin: SpeedRegion
  grabOffset: number
  edgeOffset: number
  viewport: TimelineViewport
  rect: DOMRect
  region: SpeedRegion
}

function selectSpeedRegion(id: string) {
  useDrawingStore.getState().selectAnnotation(null)
  useVoiceStore.getState().select(null)
  useSpeedStore.getState().select(id)
}

export default function SpeedLane({ duration, viewport }: { duration: number; viewport: TimelineViewport }) {
  const regions = useSpeedStore((s) => s.regions)
  const selectedId = useSpeedStore((s) => s.selectedId)
  const laneRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragging = drag !== null

  useEffect(() => {
    if (!dragging) return

    const handleMouseMove = (e: MouseEvent) => {
      const current = dragRef.current
      if (!current) return
      const { rect, viewport } = current
      const pointer = timelineTimeAt(e.clientX, rect, viewport) - current.edgeOffset
      const { fps, currentTime } = useVideoStore.getState()
      const region = dragSpeedRegion(current.origin, current.edge, pointer, current.grabOffset, {
        duration,
        fps,
        playhead: currentTime,
        pxPerSecond: rect.width / viewport.span,
        free: e.altKey,
      })
      const next = { ...current, region }
      dragRef.current = next
      setDrag(next)
    }

    const handleMouseUp = () => {
      const finished = dragRef.current
      dragRef.current = null
      setDrag(null)
      if (!finished) return
      const { origin, region } = finished
      if (region.start !== origin.start || region.end !== origin.end) useSpeedStore.getState().place(region)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('blur', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('blur', handleMouseUp)
    }
  }, [dragging, duration])

  const startDrag = (e: React.MouseEvent, region: SpeedRegion, edge: Edge) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const rect = laneRef.current?.getBoundingClientRect()
    if (!rect?.width) return
    const pointer = timelineTimeAt(e.clientX, rect, viewport)
    selectSpeedRegion(region.id)
    const next = { edge, origin: region, grabOffset: pointer - region.start, edgeOffset: edge === 'move' ? 0 : pointer - region[edge], viewport, rect, region }
    dragRef.current = next
    setDrag(next)
  }

  return (
    <div
      ref={laneRef}
      className="absolute inset-x-0 top-8 h-4 bg-surface-elevated/40 border-b border-border-subtle/50"
      aria-label="Speed lane"
    >
      {regions.map((stored) => {
        const region = drag && drag.origin.id === stored.id ? drag.region : stored
        const isSelected = selectedId === region.id
        const range = timelineRange(region.start, region.end, viewport)
        if (!range) return null
        const visibleStart = Math.max(region.start, viewport.start)
        const visibleLength = Math.min(region.end, viewport.start + viewport.span) - visibleStart
        const rampLength = (region.end - region.start) * rampFraction(region)
        const percent = (time: number) => ((time - visibleStart) / visibleLength) * 100
        const backgroundImage = visibleLength > 0 ? [
          `linear-gradient(to right, rgb(0 0 0 / 45%) ${percent(region.start)}%, transparent ${percent(region.start + rampLength)}%)`,
          `linear-gradient(to right, transparent ${percent(region.end - rampLength)}%, rgb(0 0 0 / 45%) ${percent(region.end)}%)`,
        ].join(', ') : undefined
        return (
          <div
            key={region.id}
            role="button"
            data-timeline-item
            tabIndex={0}
            aria-label={`Speed region ${formatSpeed(region.speed)}`}
            aria-pressed={isSelected}
            className={`absolute top-0.5 bottom-0.5 rounded-sm cursor-grab group bg-accent overflow-hidden ${
              isSelected ? 'ring-2 ring-accent-hover z-10' : 'opacity-85 hover:opacity-100'
            }`}
            style={{ left: `${range.left}%`, width: `${range.width}%`, minWidth: 5, backgroundImage }}
            onMouseDown={(e) => startDrag(e, region, 'move')}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                selectSpeedRegion(region.id)
              }
            }}
          >
            <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-accent-text leading-none truncate px-1 pointer-events-none">
              {formatSpeed(region.speed)}
            </span>
            {range.showStart && <div
              className="absolute left-0 top-0 bottom-0 w-1.5 max-w-[40%] cursor-ew-resize hover:bg-white/40"
              onMouseDown={(e) => startDrag(e, region, 'start')}
            />}
            {range.showEnd && <div
              className="absolute right-0 top-0 bottom-0 w-1.5 max-w-[40%] cursor-ew-resize hover:bg-white/40"
              onMouseDown={(e) => startDrag(e, region, 'end')}
            />}
          </div>
        )
      })}
    </div>
  )
}

export function SpeedRegionDetails({ region }: { region: SpeedRegion }) {
  const setSpeed = useSpeedStore((s) => s.setSpeed)
  const remove = useSpeedStore((s) => s.remove)
  return (
    <div className="mt-2 p-3 bg-surface-sunken rounded-lg flex items-center gap-4 flex-wrap">
      <span className="text-xs text-text-tertiary">Speed:</span>
      <div className="flex items-center gap-1">
        {SPEED_CHIPS.map((speed) => (
          <button
            key={speed}
            onClick={() => setSpeed(region.id, speed)}
            className={`px-2 h-7 rounded text-xs whitespace-nowrap transition-all ${
              region.speed === speed ? 'bg-accent-subtle ring-1 ring-accent' : 'hover:bg-surface-elevated'
            }`}
            aria-pressed={region.speed === speed}
          >
            {formatSpeed(speed)}
          </button>
        ))}
      </div>
      <div className="flex-1" />
      <Button onClick={() => remove(region.id)} variant="danger" size="sm">
        Delete
      </Button>
    </div>
  )
}
