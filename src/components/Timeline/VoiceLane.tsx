import { Mic } from 'lucide-react'
import { useVoiceStore } from '@/stores/voiceStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { Button, Select } from '@/components/ui'
import { playVoiceClip, stopVoice } from '@/voice/voicePlayback'
import { takeRunning } from '@/voice/takeRecording'
import { frozenVoicesAt, voiceHoldSeconds, takeRange } from '@/utils/voiceClips'
import { timelineRange, type TimelineViewport } from '@/utils/timelineViewport'
import type { VoiceClip, VoiceDuck } from '@/types/voice'
import { useMicrophone } from '@/voice/microphone'
import VoiceEditControls from './VoiceEditControls'
import VoiceWaveform from './VoiceWaveform'

function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)}s`
}

function voiceTitle(clip: VoiceClip): string {
  const seconds = clip.take ? voiceHoldSeconds(clip) : clip.duration
  return `Voice, ${formatSeconds(seconds)}, ${clip.frozen ? 'on a frozen frame' : 'over the video'}${clip.take ? ', part of a take' : ''}`
}

type LaneItem = { kind: 'clip'; clip: VoiceClip } | { kind: 'take'; id: string; pieces: VoiceClip[] }

function laneItems(clips: VoiceClip[]): LaneItem[] {
  const items: LaneItem[] = []
  const takes = new Map<string, VoiceClip[]>()
  for (const clip of clips) {
    if (!clip.take) {
      items.push({ kind: 'clip', clip })
      continue
    }
    const pieces = takes.get(clip.take.id)
    if (pieces) {
      pieces.push(clip)
    } else {
      const created = [clip]
      takes.set(clip.take.id, created)
      items.push({ kind: 'take', id: clip.take.id, pieces: created })
    }
  }
  return items
}

function selectVoiceClip(id: string) {
  useDrawingStore.getState().selectAnnotation(null)
  useSpeedStore.getState().select(null)
  useVoiceStore.getState().select(id)
}

function VoiceBar({ clip, viewport, selected, slot }: { clip: VoiceClip; viewport: TimelineViewport; selected: boolean; slot: number }) {
  const range = timelineRange(clip.startTime, clip.startTime + (clip.frozen ? 0 : clip.duration), viewport)
  if (!range) return null
  const style = clip.frozen
    ? { left: `min(calc(${range.left}% + ${slot * 14}px), calc(100% - 14px))`, width: 14 }
    : { left: `${range.left}%`, width: `${range.width}%`, minWidth: 10 }
  return (
    <div
      role="button"
      data-timeline-item
      tabIndex={0}
      aria-label={voiceTitle(clip)}
      aria-pressed={selected}
      title={voiceTitle(clip)}
      className={`absolute top-0.5 bottom-0.5 rounded-sm cursor-pointer bg-accent overflow-hidden flex items-center justify-center pointer-events-auto ${
        selected ? 'ring-2 ring-accent-hover z-10' : 'opacity-85 hover:opacity-100'
      }`}
      style={style}
      onClick={(e) => {
        e.stopPropagation()
        selectVoiceClip(clip.id)
        if (!takeRunning() && !useMicrophone.getState().sampling) playVoiceClip(clip)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          selectVoiceClip(clip.id)
          if (!takeRunning() && !useMicrophone.getState().sampling) playVoiceClip(clip)
        }
      }}
    >
      {clip.frozen ? (
        <Mic className="w-2.5 h-2.5 text-accent-text pointer-events-none" aria-hidden="true" />
      ) : (
        <span className="text-[10px] font-medium text-accent-text leading-none truncate px-1 pointer-events-none">
          {formatSeconds(clip.duration)}
        </span>
      )}
    </div>
  )
}

export default function VoiceLane({ viewport, topClass }: { viewport: TimelineViewport; topClass: string }) {
  const clips = useVoiceStore((s) => s.clips)
  const selectedId = useVoiceStore((s) => s.selectedId)
  const fps = useVideoStore((s) => s.fps)
  if (clips.length === 0) return null
  const bar = (clip: VoiceClip) => (
    <VoiceBar key={clip.id} clip={clip} viewport={viewport} selected={selectedId === clip.id}
      slot={clip.frozen ? frozenVoicesAt(clips, clip.startTime, fps).indexOf(clip) : 0} />
  )

  return (
    <div
      className={`absolute inset-x-0 ${topClass} h-4 overflow-hidden bg-surface-elevated border-b border-border-subtle`}
      aria-label="Voice lane"
      onClick={() => {
        useVoiceStore.getState().select(null)
        stopVoice('preview')
      }}
    >
      {laneItems(clips).map((item) => {
        if (item.kind === 'clip') return bar(item.clip)
        const range = takeRange(item.pieces)
        const visible = timelineRange(range.start, range.end, viewport)
        if (!visible) return null
        const total = item.pieces.reduce((sum, piece) => sum + voiceHoldSeconds(piece), 0)
        return (
          <div
            key={item.id}
            role="group"
            aria-label={`Take, ${item.pieces.length} pieces, ${formatSeconds(total)}`}
            className="absolute inset-0 pointer-events-none"
          >
            <div
              aria-hidden="true"
              className="absolute top-1/2 h-px bg-accent"
              style={{ left: `${visible.left}%`, width: `${visible.width}%` }}
            />
            {item.pieces.map(bar)}
          </div>
        )
      })}
    </div>
  )
}

export function VoiceDuckSelect() {
  const duck = useVoiceStore((s) => s.duck)
  const setDuck = useVoiceStore((s) => s.setDuck)
  return (
    <label className="flex items-center gap-1 text-xs text-text-tertiary">
      Game sound under voice
      <Select
        value={duck}
        onChange={(e) => {
          setDuck(e.target.value as VoiceDuck)
          e.currentTarget.blur()
        }}
        aria-label="Game sound under voice"
        className="!text-xs !py-0.5 !px-2"
      >
        <option value="low">Low</option>
        <option value="off">Muted</option>
        <option value="full">Full</option>
      </Select>
    </label>
  )
}

export function VoiceClipDetails({ clip }: { clip: VoiceClip }) {
  const remove = useVoiceStore((s) => s.remove)
  const removeTake = useVoiceStore((s) => s.removeTake)
  const clips = useVoiceStore((s) => s.clips)
  const fps = useVideoStore((s) => s.fps)
  const sampling = useMicrophone((s) => s.sampling)
  const framePieces = clip.frozen ? frozenVoicesAt(clips, clip.startTime, fps) : []
  const takeId = clip.take?.id
  return (
    <div className="mt-2 p-3 bg-surface-sunken rounded-lg flex items-center gap-4 flex-wrap">
      <span className="text-xs text-text-tertiary">{voiceTitle(clip)}</span>
      {framePieces.length > 1 && (
        <Select aria-label="Narration piece on this frame" value={clip.id} disabled={sampling} onChange={(event) => {
          const piece = framePieces.find((entry) => entry.id === event.currentTarget.value)
          if (piece) {
            selectVoiceClip(piece.id)
            if (!takeRunning()) playVoiceClip(piece)
          }
        }}>
          {framePieces.map((piece, index) => <option key={piece.id} value={piece.id}>{`Piece ${index + 1} · ${formatSeconds(piece.duration)}`}</option>)}
        </Select>
      )}
      <VoiceWaveform clip={clip} />
      <div className="flex-1" />
      <Button
        onClick={() => {
          stopVoice()
          remove(clip.id)
        }}
        variant="danger"
        size="sm"
        disabled={sampling}
      >
        Delete
      </Button>
      {takeId && (
        <Button
          onClick={() => {
            stopVoice()
            removeTake(takeId)
          }}
          variant="danger"
          size="sm"
          disabled={sampling}
        >
          Delete take
        </Button>
      )}
      <VoiceEditControls key={`${clip.id}:${clip.duration}:${clip.take?.offset ?? 0}`} clip={clip} />
    </div>
  )
}
