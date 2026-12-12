import { useRef, useState, useCallback, useEffect, useMemo } from 'react'
import { ChevronDown, ChevronUp, ZoomIn, ZoomOut, Trash2, Snowflake, ListOrdered } from 'lucide-react'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore, type Annotation } from '@/stores/drawingStore'
import { useClipStore } from '@/stores/clipStore'
import { useSpeedStore } from '@/stores/speedStore'
import SpeedLane, { SpeedRegionDetails } from './SpeedLane'
import VoiceLane, { VoiceClipDetails, VoiceDuckSelect } from './VoiceLane'
import { TimelineExtras, Filmstrip } from './TimelineExtras'
import TeachingSequence from './TeachingSequence'
import { annotationLabel } from './annotationLabel'
import { useVoiceStore } from '@/stores/voiceStore'
import { stopVoice } from '@/voice/voicePlayback'
import { deleteKeyTarget } from '@/utils/speedLane'
import { PRESET_COLORS } from '@/stores/toolStore'
import { Button, IconButton, Select } from '@/components/ui'
import type { Clip } from '@/types/clip'
import WaveformDisplay from './WaveformDisplay'
import { revealKind } from '@/export/reveal'
import { recolorKeepingAlpha } from '@/utils/surfaceShape'
import { recolorBroadcastGraphic } from '@/utils/annotationStyle'
import { parseDrawIn } from '@/utils/drawInInput'
import { snapTime, snapTargets, freezeFieldState, frameWithin, dragEndSyncTimes, startsOnFrameStart, barStart, carrierDropCollides } from '@/utils/timelineSnap'
import { assignRows, rowCount, hiddenRowsBelow, laneTopFor } from '@/utils/timelineRows'
import { setFrameFreeze } from '@/utils/freezeMarkers'
import { findFreezeCarrierAt } from '@/utils/freezeFrame'
import { sequenceDrawings } from '@/utils/freezeSequence'
import { clampViewport, fitTimelineRange, followTimelineTime, formatTimelineTime, isTimelineTimeVisible, timelinePosition, timelineRange, timelineRuler, timelineTimeAt, zoomViewport, type TimelineViewport } from '@/utils/timelineViewport'

interface ClipBarProps {
  clip: Clip
  index: number
  viewport: TimelineViewport
  duration: number
  isSelected: boolean
  onSelect: (seekToStart: boolean) => void
  onUpdateRange: (start: number, end: number) => void
}

// A thin lane bar for one clip: click selects + seeks, edge handles resize.
// Kept intentionally simple (no "move whole bar" drag) since edges alone
// cover the coach's workflow, and it keeps 30+ bars cheap to re-render.
function ClipBar({ clip, index, viewport, duration, isSelected, onSelect, onUpdateRange }: ClipBarProps) {
  const [isDragging, setIsDragging] = useState<'start' | 'end' | null>(null)
  const [isHovered, setIsHovered] = useState(false)
  const dragGeometry = useRef<{ rect: DOMRect; viewport: TimelineViewport; grabOffset: number } | null>(null)
  const movedEdge = useRef(false)

  const handleEdgeMouseDown = (e: React.MouseEvent, edge: 'start' | 'end') => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.parentElement?.parentElement?.getBoundingClientRect()
    if (!rect?.width) return
    dragGeometry.current = { rect, viewport, grabOffset: timelineTimeAt(e.clientX, rect, viewport) - clip[edge] }
    movedEdge.current = true
    setIsDragging(edge)
    onSelect(false)
  }

  useEffect(() => {
    if (!isDragging) return

    const handleMouseMove = (e: MouseEvent) => {
      const geometry = dragGeometry.current
      if (!geometry) return
      const time = timelineTimeAt(e.clientX, geometry.rect, geometry.viewport) - geometry.grabOffset

      if (isDragging === 'start') {
        onUpdateRange(Math.max(0, Math.min(time, clip.end)), clip.end)
      } else {
        onUpdateRange(clip.start, Math.min(duration, Math.max(time, clip.start)))
      }
    }

    const handleMouseUp = () => setIsDragging(null)

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('blur', handleMouseUp)

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('blur', handleMouseUp)
    }
  }, [isDragging, clip.start, clip.end, duration, onUpdateRange])

  const range = timelineRange(clip.start, clip.end, viewport)
  if (!range) return null

  return (
    <div
      role="button"
      data-timeline-item
      tabIndex={0}
      aria-label={`Clip ${index + 1}: ${clip.name}`}
      aria-pressed={isSelected}
      className={`absolute top-0.5 bottom-0.5 rounded-sm cursor-pointer group ${
        isSelected ? 'ring-2 ring-accent z-10' : 'opacity-85 hover:opacity-100'
      }`}
      style={{ left: `${range.left}%`, width: `${range.width}%`, minWidth: 5, backgroundColor: clip.color }}
      onMouseDown={() => { movedEdge.current = false }}
      onClick={(e) => {
        e.stopPropagation()
        if (!movedEdge.current) onSelect(true)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(true)
        }
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {isHovered && !isDragging && (
        <div className="chrome-reset absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded shadow-lg border border-border-subtle pointer-events-none z-30 whitespace-nowrap">
          <span className="font-medium">{clip.name}</span>
          <span className="text-text-disabled ml-1.5">{formatTimelineTime(clip.start, 2)}–{formatTimelineTime(clip.end, 2)}</span>
          {clip.tags.length > 0 && <span className="text-text-tertiary ml-1.5">{clip.tags.join(', ')}</span>}
        </div>
      )}
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-white leading-none truncate px-1 pointer-events-none">
        {index + 1}
      </span>
      {/* Start handle */}
      {range.showStart && <div
        className="absolute left-0 top-0 bottom-0 w-1.5 max-w-[40%] cursor-ew-resize opacity-0 group-hover:opacity-100 hover:bg-white/40"
        onMouseDown={(e) => handleEdgeMouseDown(e, 'start')}
        onClick={(e) => e.stopPropagation()}
      />}
      {/* End handle */}
      {range.showEnd && <div
        className="absolute right-0 top-0 bottom-0 w-1.5 max-w-[40%] cursor-ew-resize opacity-0 group-hover:opacity-100 hover:bg-white/40"
        onMouseDown={(e) => handleEdgeMouseDown(e, 'end')}
        onClick={(e) => e.stopPropagation()}
      />}
    </div>
  )
}

interface TimelineMarkerProps {
  annotation: Annotation
  viewport: TimelineViewport
  duration: number
  isSelected: boolean
  onSelect: () => void
  row: number
  onUpdateTime: (startTime: number, endTime: number) => void
  onDragStart: () => void
  onDragEnd: () => void
}

function TimelineMarker({ annotation, viewport, duration, isSelected, row, onSelect, onUpdateTime, onDragStart, onDragEnd }: TimelineMarkerProps) {
  const [isDragging, setIsDragging] = useState<'move' | 'start' | 'end' | null>(null)
  const [isHovered, setIsHovered] = useState(false)
  const markerRef = useRef<HTMLDivElement>(null)
  const dragStartRef = useRef(annotation.startTime)
  const dragEndRef = useRef(annotation.endTime)
  const dragGeometry = useRef<{ rect: DOMRect; viewport: TimelineViewport; grabOffset: number } | null>(null)

  const handleMouseDown = (e: React.MouseEvent, type: 'move' | 'start' | 'end') => {
    if (e.button !== 0) return
    e.stopPropagation()
    const rect = markerRef.current?.parentElement?.getBoundingClientRect()
    if (!rect?.width) return
    dragStartRef.current = annotation.startTime
    dragEndRef.current = annotation.endTime
    const anchor = type === 'end' ? annotation.endTime : annotation.startTime
    dragGeometry.current = { rect, viewport, grabOffset: timelineTimeAt(e.clientX, rect, viewport) - anchor }
    setIsDragging(type)
    onDragStart()
    onSelect()
  }

  useEffect(() => {
    if (!isDragging) return

    const handleMouseMove = (e: MouseEvent) => {
      const geometry = dragGeometry.current
      if (!geometry) return
      const time = timelineTimeAt(e.clientX, geometry.rect, geometry.viewport) - geometry.grabOffset
      const { fps, currentTime } = useVideoStore.getState()
      const targets = snapTargets(useDrawingStore.getState().annotations, currentTime, annotation)
      const snap = (t: number) => snapTime(t, targets, geometry.rect.width / geometry.viewport.span, fps, e.altKey)

      const exact = startsOnFrameStart(annotation)
      if (isDragging === 'move') {
        const annotationDuration = annotation.endTime - annotation.startTime
        const newStart = frameWithin(snap(time), 0, duration - annotationDuration, fps, exact)
        onUpdateTime(newStart, newStart + annotationDuration)
      } else if (isDragging === 'start') {
        const newStart = frameWithin(snap(time), 0, annotation.endTime - 0.1, fps, exact)
        onUpdateTime(newStart, annotation.endTime)
      } else if (isDragging === 'end') {
        const newEnd = frameWithin(snap(time), annotation.startTime + 0.1, duration, fps)
        onUpdateTime(annotation.startTime, newEnd)
      }
    }

    const handleMouseUp = () => {
      setIsDragging(null)
      onDragEnd()
      const finalStart = useDrawingStore.getState().annotations.find((a) => a.id === annotation.id)?.startTime
      if (finalStart === undefined) return
      // One freeze per frame: a carrier dropped on another carrier's frame goes back.
      if (carrierDropCollides(useDrawingStore.getState().annotations, annotation.id, useVideoStore.getState().fps)) {
        onUpdateTime(dragStartRef.current, dragEndRef.current)
        return
      }
      const times = dragEndSyncTimes(annotation.toolType, isDragging, dragStartRef.current, finalStart)
      if (times) useDrawingStore.getState().syncFrames(times)
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    window.addEventListener('blur', handleMouseUp)

    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      window.removeEventListener('blur', handleMouseUp)
    }
  }, [isDragging, annotation, duration, onUpdateTime, onDragEnd])

  // A marker removed mid-drag never sees mouseup; release the frozen rows.
  useEffect(() => {
    if (!isDragging) return
    return onDragEnd
  }, [isDragging, onDragEnd])

  // Get color based on annotation type
  const getColor = () => {
    const id = annotation.id
    if (id.startsWith('path')) return 'bg-red-500/80'
    if (id.startsWith('arc-arrow')) return 'bg-amber-500/80'
    if (id.startsWith('arrow')) return 'bg-orange-500/80'
    if (id.startsWith('pass')) return 'bg-teal-500/80'
    if (id.startsWith('line')) return 'bg-yellow-500/80'
    if (id.startsWith('rectangle')) return 'bg-green-500/80'
    if (id.startsWith('circle')) return 'bg-cyan-500/80'
    if (id.startsWith('text')) return 'bg-blue-500/80'
    if (id.startsWith('spotlight')) return 'bg-yellow-400/80'
    if (id.startsWith('magnifier')) return 'bg-cyan-400/80'
    if (id.startsWith('ring')) return 'bg-pink-500/80'
    if (id.startsWith('badge')) return 'bg-violet-500/80'
    if (id.startsWith('zone')) return 'bg-lime-500/80'
    if (id.startsWith('callout')) return 'bg-indigo-500/80'
    if (id.startsWith('tracker')) return 'bg-purple-500/80'
    if (id.startsWith('freeze')) return 'bg-sky-400/80'
    return 'bg-text-tertiary'
  }

  const range = timelineRange(annotation.startTime, annotation.endTime, viewport)
  if (!range) return null

  return (
    <div
      ref={markerRef}
      data-timeline-item
      className={`absolute h-6 rounded-md cursor-pointer group ${getColor()} ${
        isSelected ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface-sunken' : 'opacity-80 hover:opacity-100'
      }`}
      style={{
        left: `${range.left}%`,
        width: `${range.width}%`,
        minWidth: 6,
        top: `${row * 28 + 4}px`,
      }}
      onMouseDown={(e) => handleMouseDown(e, 'move')}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Hover tooltip */}
      {isHovered && !isDragging && (
        <div className="chrome-reset absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded shadow-lg border border-border-subtle pointer-events-none z-30 whitespace-nowrap">
          <span className="font-medium capitalize">{annotationLabel(annotation)}</span>
          <span className="text-text-disabled ml-1.5">{formatTimelineTime(annotation.startTime, 2)}–{formatTimelineTime(annotation.endTime, 2)}</span>
        </div>
      )}
      {/* Start handle */}
      {range.showStart && <div
        className="absolute left-0 top-0 bottom-0 w-2 max-w-[40%] cursor-ew-resize hover:bg-white/30 rounded-l"
        onMouseDown={(e) => handleMouseDown(e, 'start')}
      />}
      {/* End handle */}
      {range.showEnd && <div
        className="absolute right-0 top-0 bottom-0 w-2 max-w-[40%] cursor-ew-resize hover:bg-white/30 rounded-r"
        onMouseDown={(e) => handleMouseDown(e, 'end')}
      />}
      {/* Label */}
      <div className="px-2 text-xs text-white truncate leading-6 flex items-center gap-1">
        {annotation.freezeDuration ? (
          <>
            <Snowflake className="w-3 h-3 flex-shrink-0" />
            <span>{annotation.freezeDuration}s</span>
          </>
        ) : (
          annotationLabel(annotation)
        )}
      </div>
    </div>
  )
}

export default function AnnotationTimeline() {
  const timelineRef = useRef<HTMLDivElement>(null)
  const { currentTime, duration, seek, inPoint, outPoint, fps } = useVideoStore()
  const { annotations, selectedAnnotationId, selectAnnotation, updateAnnotation, removeAnnotation } = useDrawingStore()
  const { clips, selectedClipId, selectClip, updateClip } = useClipStore()
  const speedRegions = useSpeedStore((s) => s.regions)
  const selectedSpeedId = useSpeedStore((s) => s.selectedId)
  const selectedSpeedRegion = speedRegions.find((r) => r.id === selectedSpeedId)
  const hasSpeedLane = speedRegions.length > 0
  const voiceClips = useVoiceStore((s) => s.clips)
  const selectedVoiceId = useVoiceStore((s) => s.selectedId)
  const selectedVoiceClip = voiceClips.find((c) => c.id === selectedVoiceId)
  const hasVoiceLane = voiceClips.length > 0
  const { px: laneTopPx, cls: laneTop } = laneTopFor(hasSpeedLane, hasVoiceLane)
  const voiceLaneTop = laneTopFor(hasSpeedLane, false).cls
  const [userHeight, setUserHeight] = useState<number | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [filmstrip, setFilmstrip] = useState(false)
  const [sequenceTime, setSequenceTime] = useState<number | null>(null)
  const [followPlayhead, setFollowPlayhead] = useState(true)
  const [view, setView] = useState<TimelineViewport | null>(null)
  const viewport = useMemo(() => clampViewport(view ?? { start: 0, span: duration }, duration), [view, duration])
  const zoomed = viewport.span < duration
  const interacting = useRef(false)
  const scrubPointer = useRef<number | null>(null)
  const resizeOrigin = useRef<{ y: number; height: number } | null>(null)
  const [laneScroll, setLaneScroll] = useState(0)
  const laneRef = useRef<HTMLDivElement>(null)
  const [trackWidth, setTrackWidth] = useState(0)
  const [draggedMarker, setDraggedMarker] = useState<string | null>(null)
  const visibleAnnotations = useMemo(
    () => annotations.filter((annotation) => timelineRange(annotation.startTime, annotation.endTime, viewport)),
    [annotations, viewport],
  )
  const computedRows = useMemo(
    () => assignRows(visibleAnnotations, trackWidth ? (6 * viewport.span) / trackWidth : 0),
    [visibleAnnotations, trackWidth, viewport.span],
  )
  // Rows stay put while a bar is dragged so it does not jump under the cursor.
  const rowsRef = useRef(computedRows)
  if (!draggedMarker) rowsRef.current = computedRows
  const rows = rowsRef.current
  const totalRows = rowCount(rows)
  const minHeight = laneTopPx + 32
  const containerHeight = Math.max(minHeight, userHeight ?? laneTopPx + Math.max(1, Math.min(totalRows, 3)) * 28 + 8)
  const laneViewport = Math.max(0, containerHeight - laneTopPx)
  const hiddenBelow = hiddenRowsBelow(laneScroll, laneViewport, totalRows)
  const scrolledDown = laneScroll > 0
  const handleMarkerDragEnd = useCallback(() => setDraggedMarker(null), [])

  useEffect(() => {
    setLaneScroll(laneRef.current?.scrollTop ?? 0)
  }, [collapsed, totalRows, containerHeight])

  // Track the timeline div width for waveform rendering
  useEffect(() => {
    const el = timelineRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setTrackWidth(entry.contentRect.width)
      }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [collapsed, duration])

  useEffect(() => {
    const finishInteraction = () => { interacting.current = false }
    window.addEventListener('pointerup', finishInteraction)
    window.addEventListener('pointercancel', finishInteraction)
    window.addEventListener('blur', finishInteraction)
    return () => {
      window.removeEventListener('pointerup', finishInteraction)
      window.removeEventListener('pointercancel', finishInteraction)
      window.removeEventListener('blur', finishInteraction)
    }
  }, [])

  useEffect(() => {
    if (!followPlayhead) return
    return useVideoStore.subscribe((state, previous) => {
      if (state.currentTime === previous.currentTime || interacting.current) return
      setView((oldView) => oldView && followTimelineTime(oldView, state.currentTime, state.duration))
    })
  }, [followPlayhead])

  const selectedClip = clips.find((clip) => clip.id === selectedClipId)
  const runTimelineCommand = useCallback((command: string) => {
    const { currentTime, duration, fps } = useVideoStore.getState()
    if (!duration || interacting.current) return
    if (command === 'reset') {
      setView(null)
    } else if (command === 'fit') {
      if (!selectedClip) return
      const fitted = fitTimelineRange(selectedClip.start, selectedClip.end, duration, fps)
      setView(fitted)
      if (!isTimelineTimeVisible(currentTime, fitted)) setFollowPlayhead(false)
    } else if (command === 'in' || command === 'out') {
      setView((oldView) => zoomViewport(oldView ?? { start: 0, span: duration }, duration, fps, currentTime, command === 'in' ? 0.5 : 2))
    } else {
      return
    }
    setCollapsed(false)
  }, [selectedClip])

  useEffect(() => {
    const handler = (event: Event) => runTimelineCommand((event as CustomEvent<string>).detail)
    window.addEventListener('timeline-command', handler)
    return () => window.removeEventListener('timeline-command', handler)
  }, [runTimelineCommand])

  const panTimeline = useCallback((change: (start: number) => number) => {
    if (!zoomed || interacting.current) return
    setFollowPlayhead(false)
    setView((oldView) => oldView && clampViewport({ ...oldView, start: change(oldView.start) }, duration))
  }, [duration, zoomed])

  useEffect(() => {
    const track = timelineRef.current
    if (!track || !zoomed) return
    const wheelPan = (event: WheelEvent) => {
      if (event.ctrlKey) return
      const delta = Math.abs(event.deltaX) >= Math.abs(event.deltaY) || !event.shiftKey ? event.deltaX : event.deltaY
      if (!delta) return
      event.preventDefault()
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? trackWidth : 1
      panTimeline((start) => start + (delta * scale * viewport.span) / Math.max(1, trackWidth))
    }
    track.addEventListener('wheel', wheelPan, { passive: false })
    return () => track.removeEventListener('wheel', wheelPan)
  }, [collapsed, panTimeline, trackWidth, viewport.span, zoomed])

  const seekFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    seek(timelineTimeAt(event.clientX, event.currentTarget.getBoundingClientRect(), viewport))
  }

  const startScrub = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('[data-timeline-item]')) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    scrubPointer.current = event.pointerId
    seekFromPointer(event)
    useSpeedStore.getState().select(null)
    useVoiceStore.getState().select(null)
    if ((event.target as Element).closest('[aria-label="Voice lane"]')) stopVoice('preview')
  }

  const handleUpdateTime = useCallback((id: string, startTime: number, endTime: number) => {
    updateAnnotation(id, { startTime, endTime })
  }, [updateAnnotation])

  const handleDeleteSelected = useCallback(() => {
    if (selectedAnnotationId) {
      removeAnnotation(selectedAnnotationId)
    }
  }, [selectedAnnotationId, removeAnnotation])

  // Selecting an annotation (here or on the canvas) clears the speed region selection
  useEffect(() => {
    if (selectedAnnotationId) {
      useSpeedStore.getState().select(null)
      useVoiceStore.getState().select(null)
    }
  }, [selectedAnnotationId])

  // Keyboard handler for delete: a selected speed region wins over an annotation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const what = deleteKeyTarget(
        { key: e.key, tagName: target.tagName, isContentEditable: target.isContentEditable },
        selectedSpeedId,
        selectedAnnotationId,
        selectedVoiceId,
      )
      if (what === 'voice' && selectedVoiceId) {
        stopVoice()
        useVoiceStore.getState().remove(selectedVoiceId)
      } else if (what === 'region' && selectedSpeedId) useSpeedStore.getState().remove(selectedSpeedId)
      else if (what === 'deselect-region') useSpeedStore.getState().select(null)
      else if (what === 'deselect-voice') useVoiceStore.getState().select(null)
      else if (what === 'annotation') handleDeleteSelected()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedSpeedId, selectedAnnotationId, selectedVoiceId, handleDeleteSelected])

  // Resize handle for timeline height
  const handleResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeOrigin.current = { y: event.clientY, height: containerHeight }
  }

  const toggleFollowPlayhead = () => {
    if (!followPlayhead) {
      setView((oldView) => oldView && followTimelineTime(oldView, useVideoStore.getState().currentTime, duration))
    }
    setFollowPlayhead(!followPlayhead)
  }

  const ticks = useMemo(() => timelineRuler(viewport, trackWidth), [viewport, trackWidth])

  if (!Number.isFinite(duration) || duration <= 0) return null
  const canZoomIn = zoomViewport(viewport, duration, fps, currentTime, 0.5).span < viewport.span
  const selectedAnnotation = annotations.find((annotation) => annotation.id === selectedAnnotationId)
  const sequenceTarget = selectedAnnotation?.startTime ?? currentTime
  const canOpenSequence = sequenceDrawings(annotations, sequenceTarget, fps).length > 0
  const marks = inPoint !== null && outPoint !== null && outPoint >= inPoint ? timelineRange(inPoint, outPoint, viewport) : null

  return (
    <div className="bg-surface-elevated border-t border-border-subtle px-4 py-1.5">
      {/* Resize handle */}
      {!collapsed && <div
        className="h-2 -mt-1.5 cursor-ns-resize group flex items-center justify-center"
        onPointerDown={handleResizeStart}
        onPointerMove={(event) => {
          const origin = resizeOrigin.current
          if (origin) setUserHeight(Math.max(minHeight, Math.min(480, origin.height + origin.y - event.clientY)))
        }}
        onLostPointerCapture={() => { resizeOrigin.current = null }}
        onDoubleClick={() => setUserHeight(null)}
        title="Drag to resize. Double-click to fit."
      >
        <div className="w-10 h-1 rounded-full bg-border-subtle group-hover:bg-text-disabled transition-colors" />
      </div>}

      {/* Timeline header */}
      <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2.5 gap-1"
          aria-expanded={!collapsed}
          aria-controls="annotation-timeline-body"
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          Timeline
        </Button>
        {!collapsed && (
          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-1">
            <TimelineExtras filmstrip={filmstrip} onToggle={() => setFilmstrip(!filmstrip)} />
            <div className="flex items-center gap-0.5" role="group" aria-label="Timeline zoom">
              <IconButton variant="subtle" size="sm" aria-label="Zoom out timeline" title="Zoom out timeline" disabled={!zoomed} onClick={() => runTimelineCommand('out')}>
                <ZoomOut className="w-4 h-4" />
              </IconButton>
              <IconButton variant="subtle" size="sm" aria-label="Zoom in timeline" title="Zoom in timeline" disabled={!canZoomIn} onClick={() => runTimelineCommand('in')}>
                <ZoomIn className="w-4 h-4" />
              </IconButton>
              <Button variant="ghost" size="sm" disabled={!selectedClip} onClick={() => runTimelineCommand('fit')}>Fit Clip</Button>
              <Button variant="ghost" size="sm" disabled={!zoomed} onClick={() => runTimelineCommand('reset')}>Full Video</Button>
            </div>
            <Button
              variant={followPlayhead ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={followPlayhead}
              aria-label="Follow playhead"
              title="Follow playhead"
              onClick={toggleFollowPlayhead}
            >
              Follow
            </Button>
            <Button
              variant={sequenceTime === null ? 'ghost' : 'secondary'}
              size="sm"
              aria-expanded={sequenceTime !== null}
              title={canOpenSequence ? 'Edit the teaching sequence on this frame' : 'Select a drawing or move to a drawn frame'}
              disabled={sequenceTime === null && !canOpenSequence}
              onClick={() => setSequenceTime(sequenceTime === null ? sequenceTarget : null)}
            >
              <ListOrdered size={14} />
              Sequence
            </Button>
            {hasVoiceLane && <VoiceDuckSelect />}
            {selectedAnnotation && (
              <Button onClick={handleDeleteSelected} variant="danger" size="sm">
                <Trash2 className="w-3 h-3" />
                Delete
              </Button>
            )}
          </div>
        )}
      </div>

      {!collapsed && (
        <div id="annotation-timeline-body" className="mt-1">
          {filmstrip && <Filmstrip view={viewport} width={trackWidth} />}
          <div
            ref={timelineRef}
            role="region"
            aria-label="Annotation timeline"
            className="relative bg-surface-sunken rounded-lg cursor-pointer overflow-hidden select-none"
            style={{ height: containerHeight }}
            onPointerDownCapture={(event) => { if (event.button === 0) interacting.current = true }}
            onPointerDown={startScrub}
            onPointerMove={(event) => { if (scrubPointer.current === event.pointerId) seekFromPointer(event) }}
            onPointerUp={(event) => {
              if (scrubPointer.current !== event.pointerId) return
              scrubPointer.current = null
              seekFromPointer(event)
            }}
            onLostPointerCapture={(event) => { if (scrubPointer.current === event.pointerId) scrubPointer.current = null }}
          >
            {/* Audio waveform background */}
            <WaveformDisplay width={trackWidth} height={containerHeight} viewport={viewport} duration={duration} />

            <div aria-hidden="true" className="absolute inset-x-0 top-0 h-4 border-b border-border-subtle pointer-events-none">
              {ticks.map(({ time, label }) => {
                const left = timelinePosition(time, viewport)
                const alignRight = label && (1 - left / 100) * trackWidth < label.length * 7 + 4
                return (
                  <div key={time} className={`absolute bottom-0 border-l border-border-subtle ${label ? 'h-4' : 'h-1.5'}`} style={{ left: `${left}%` }}>
                    {label && <span className={`absolute top-0 whitespace-nowrap text-[10px] tabular-nums leading-3 text-text-tertiary ${alignRight ? 'right-1' : 'left-1'}`}>{label}</span>}
                  </div>
                )
              })}
            </div>

            {/* Clip bars lane */}
            <div className="absolute inset-x-0 top-4 h-4 bg-surface-elevated/40 border-b border-border-subtle/50">
              {clips.map((clip, index) => (
                <ClipBar
                  key={clip.id}
                  clip={clip}
                  index={index}
                  viewport={viewport}
                  duration={duration}
                  isSelected={selectedClipId === clip.id}
                  onSelect={(seekToStart) => {
                    selectClip(clip.id)
                    if (seekToStart) seek(clip.start)
                  }}
                  onUpdateRange={(start, end) => updateClip(clip.id, { start, end })}
                />
              ))}
            </div>

            {hasSpeedLane && <SpeedLane duration={duration} viewport={viewport} />}
            <VoiceLane viewport={viewport} topClass={voiceLaneTop} />

            {/* In/Out point markers */}
            {inPoint !== null && isTimelineTimeVisible(inPoint, viewport) && (
              <div
                className={`absolute ${laneTop} bottom-0 w-0.5 bg-success z-20 pointer-events-none`}
                style={{ left: `min(${timelinePosition(inPoint, viewport)}%, calc(100% - 2px))` }}
              />
            )}
            {outPoint !== null && isTimelineTimeVisible(outPoint, viewport) && (
              <div
                className={`absolute ${laneTop} bottom-0 w-0.5 bg-error z-20 pointer-events-none`}
                style={{ left: `min(${timelinePosition(outPoint, viewport)}%, calc(100% - 2px))` }}
              />
            )}
            {marks && (
              <div
                className={`absolute ${laneTop} bottom-0 bg-accent/10 z-10 pointer-events-none`}
                style={{
                  left: `${marks.left}%`,
                  width: `${marks.width}%`,
                }}
              />
            )}

            {/* Annotation markers */}
            <div
              ref={laneRef}
              onScroll={(e) => setLaneScroll(e.currentTarget.scrollTop)}
              className={`absolute inset-x-0 ${laneTop} bottom-0 overflow-x-hidden overflow-y-auto [scrollbar-width:none]`}
            >
              <div className="absolute top-0 left-0 w-px pointer-events-none" style={{ height: totalRows * 28 + 8 }} />
              {(draggedMarker ? annotations.filter((annotation) => rows.has(annotation.id) || annotation.id === draggedMarker) : visibleAnnotations).map((annotation) => (
                <TimelineMarker
                  key={annotation.id}
                  annotation={annotation}
                  viewport={viewport}
                  duration={duration}
                  isSelected={selectedAnnotationId === annotation.id}
                  row={rows.get(annotation.id) ?? 0}
                  onSelect={() => selectAnnotation(annotation.id)}
                  onUpdateTime={(start, end) => handleUpdateTime(annotation.id, start, end)}
                  onDragStart={() => setDraggedMarker(annotation.id)}
                  onDragEnd={handleMarkerDragEnd}
                />
              ))}
            </div>

            {scrolledDown && (
              <div
                className={`absolute inset-x-0 ${laneTop} h-4 z-20 pointer-events-none bg-gradient-to-b from-surface-sunken to-transparent`}
              />
            )}
            {hiddenBelow > 0 && (
              <div className="absolute inset-x-0 bottom-0 h-6 z-20 pointer-events-none flex items-end justify-center bg-gradient-to-t from-surface-sunken to-transparent">
                <span className="text-[10px] leading-none pb-0.5 text-text-tertiary">+{hiddenBelow}</span>
              </div>
            )}

            {/* Playhead */}
            {isTimelineTimeVisible(currentTime, viewport) && <div
              className="absolute top-0 bottom-0 w-0.5 bg-text-primary z-30 pointer-events-none"
              style={{ left: `min(${timelinePosition(currentTime, viewport)}%, calc(100% - 2px))` }}
            >
              <div className="absolute -top-0 left-1/2 -translate-x-1/2 w-3 h-3 bg-text-primary rotate-45" />
            </div>}
          </div>

          {zoomed && (
            <label className="mt-1 flex items-center gap-3 text-[10px] tabular-nums text-text-tertiary">
              <input
                type="range"
                aria-label="Pan timeline"
                aria-valuetext={`${formatTimelineTime(viewport.start, 2)} to ${formatTimelineTime(viewport.start + viewport.span, 2)}`}
                min={0}
                max={duration - viewport.span}
                step="any"
                value={viewport.start}
                onChange={(event) => {
                  const start = event.currentTarget.valueAsNumber
                  panTimeline(() => start)
                }}
                className="h-2 flex-1 min-w-0 accent-[var(--color-accent)]"
              />
              <span aria-hidden="true">{formatTimelineTime(viewport.start, 2)}–{formatTimelineTime(viewport.start + viewport.span, 2)}</span>
            </label>
          )}

          {selectedSpeedRegion && <SpeedRegionDetails region={selectedSpeedRegion} />}
          {selectedVoiceClip && <VoiceClipDetails clip={selectedVoiceClip} />}
          {sequenceTime !== null && <TeachingSequence time={sequenceTime} />}

          {/* Selected annotation details */}
          {selectedAnnotation && sequenceTime === null && (
            <AnnotationDetails
              annotation={selectedAnnotation}
              onUpdate={(updates) => updateAnnotation(selectedAnnotation.id, updates)}
              onUpdateAnnotation={updateAnnotation}
              onDelete={handleDeleteSelected}
            />
          )}
        </div>
      )}
    </div>
  )
}

interface AnnotationDetailsProps {
  annotation: Annotation
  onUpdate: (updates: Partial<Annotation>) => void
  onUpdateAnnotation: (id: string, updates: Partial<Annotation>) => void
  onDelete: () => void
}

function AnnotationDetails({ annotation, onUpdate, onUpdateAnnotation, onDelete }: AnnotationDetailsProps) {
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

  const handleOpacityChange = (opacity: number) => {
    if (!fabricObj) return
    fabricObj.set('opacity', opacity)
    fabricObj.canvas?.renderAll()
  }

  const currentOpacity = fabricObj?.opacity ?? 1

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
          <input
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
          <input
            type="number"
            step="0.1"
            value={annotation.endTime.toFixed(2)}
            onChange={(e) => onUpdate({ endTime: Math.max(annotation.startTime + 0.1, parseFloat(e.target.value) || 0) })}
            className="w-20 px-2 py-1 bg-surface-elevated text-text-primary text-xs rounded border border-border focus:border-accent focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Layer:</span>
          <Select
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
        {['lower-third', 'player-nameplate', 'teaching-caption', 'logo', 'route-comparison', 'passing-corridor', 'defensive-triangle'].includes(annotation.toolType) ?
          <span className="text-xs text-text-tertiary">Edit colors in Graphics</span> :
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Color:</span>
          <div className="flex items-center gap-1">
            {PRESET_COLORS.slice(0, 8).map((color) => (
              <button
                key={color}
                onClick={() => handleColorChange(color)}
                className="w-4 h-4 rounded-sm transition-all hover:scale-125 flex-shrink-0"
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
        </div>}

        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Opacity:</span>
          <input
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={currentOpacity}
            onChange={(e) => handleOpacityChange(parseFloat(e.target.value))}
            className="w-20 h-1 accent-[var(--color-accent)]"
          />
          <span className="text-xs text-text-disabled w-8">{Math.round(currentOpacity * 100)}%</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">Fade In:</span>
          <input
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
          <input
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
            <input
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
          <input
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
