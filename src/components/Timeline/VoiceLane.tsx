import { Mic } from 'lucide-react'
import { useVoiceStore } from '@/stores/voiceStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { Button, Select } from '@/components/ui'
import { playVoiceClip, stopVoice } from '@/voice/voicePlayback'
import { takeRunning } from '@/voice/takeRecording'
import { voiceHoldSeconds, takeRange } from '@/utils/voiceClips'
import { timelineRange, type TimelineViewport } from '@/utils/timelineViewport'
import type { VoiceClip, VoiceDuck } from '@/types/voice'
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

function VoiceBar({ clip, viewport, selected }: { clip: VoiceClip; viewport: TimelineViewport; selected: boolean }) {
  const range = timelineRange(clip.startTime, clip.startTime + (clip.frozen ? 0 : clip.duration), viewport)
  if (!range) return null
  const style = clip.frozen
    ? { left: `min(${range.left}%, calc(100% - 14px))`, width: 14 }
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
        if (!takeRunning()) playVoiceClip(clip)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          selectVoiceClip(clip.id)
          if (!takeRunning()) playVoiceClip(clip)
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
  if (clips.length === 0) return null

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
        if (item.kind === 'clip') return <VoiceBar key={item.clip.id} clip={item.clip} viewport={viewport} selected={selectedId === item.clip.id} />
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
            {item.pieces.map((piece) => (
              <VoiceBar key={piece.id} clip={piece} viewport={viewport} selected={selectedId === piece.id} />
            ))}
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
        <option value="off">Off</option>
        <option value="full">Full</option>
      </Select>
    </label>
  )
}

export function VoiceClipDetails({ clip }: { clip: VoiceClip }) {
  const remove = useVoiceStore((s) => s.remove)
  const removeTake = useVoiceStore((s) => s.removeTake)
  const takeId = clip.take?.id
  return (
    <div className="mt-2 p-3 bg-surface-sunken rounded-lg flex items-center gap-4 flex-wrap">
      <span className="text-xs text-text-tertiary">{voiceTitle(clip)}</span>
      <VoiceWaveform clip={clip} />
      <div className="flex-1" />
      <Button
        onClick={() => {
          stopVoice()
          remove(clip.id)
        }}
        variant="danger"
        size="sm"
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
        >
          Delete take
        </Button>
      )}
    </div>
  )
}
