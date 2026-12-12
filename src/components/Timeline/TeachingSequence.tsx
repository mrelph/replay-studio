import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Play, Square } from 'lucide-react'
import { Button, IconButton, toast } from '@/components/ui'
import { revealKind } from '@/export/reveal'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVideoStore } from '@/stores/videoStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { findFreezeCarrierAt } from '@/utils/freezeFrame'
import { formatTimecode, frameIndexAt, timeForFrame } from '@/utils/frames'
import { MAX_SEQUENCE_PAUSE, orderSequence, sequenceDrawings, sequenceFrame, sequencePauseSeconds, sequenceStepSeconds } from '@/utils/freezeSequence'
import { frozenVoiceAt, voiceHoldSeconds } from '@/utils/voiceClips'
import { takeRunning } from '@/voice/takeRecording'
import { annotationLabel } from './annotationLabel'

function TimingInput({ label, value, max, onCommit }: { label: string; value: number; max: number; onCommit: (value: number) => void }) {
  return (
    <input
      key={value}
      aria-label={label}
      className="w-[3.75rem] h-7 px-1 bg-surface-elevated rounded border border-border text-xs tabular-nums text-text-primary"
      type="number"
      min={0}
      max={max}
      step={0.05}
      defaultValue={value.toFixed(2)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        else if (event.key === 'Escape') {
          event.currentTarget.value = value.toFixed(2)
          event.currentTarget.blur()
        }
      }}
      onBlur={(event) => {
        const seconds = event.currentTarget.valueAsNumber
        const next = Number.isFinite(seconds) ? Math.round(Math.max(0, Math.min(max, seconds)) * 100) / 100 : value
        event.currentTarget.value = next.toFixed(2)
        if (value !== next) onCommit(next)
      }}
    />
  )
}

export default function TeachingSequence({ time }: { time: number }) {
  const annotations = useDrawingStore((state) => state.annotations)
  const selected = useDrawingStore((state) => state.selectedAnnotationId)
  const move = useDrawingStore((state) => state.moveSequenceStep)
  const select = useDrawingStore((state) => state.selectAnnotation)
  const update = useDrawingStore((state) => state.updateAnnotation)
  const fps = useVideoStore((state) => state.fps)
  const autoHold = useVideoStore((state) => state.autoHold)
  const voice = useVoiceStore((state) => frozenVoiceAt(state.clips, time, fps))
  const pendingCleanup = useRef<(() => void) | null>(null)
  const steps = useMemo(() => orderSequence(sequenceDrawings(annotations, time, fps)), [annotations, time, fps])
  const sequence = useMemo(() => sequenceFrame(steps), [steps])
  const carrier = findFreezeCarrierAt(annotations, time, fps)
  const needsFreeze = !(carrier?.freezeDuration && carrier.freezeDuration > 0)
  const hold = Math.max(carrier?.freezeDuration ?? 0, voice ? voiceHoldSeconds(voice) : 0)
  const chartDuration = Math.max(hold, sequence.end)
  const active = autoHold?.endedAt === null && frameIndexAt(autoHold.time, fps) === frameIndexAt(time, fps)
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => () => pendingCleanup.current?.(), [])
  useEffect(() => {
    if (!active || !autoHold) return
    const tick = () => setElapsed(Math.max(0, (performance.now() - autoHold.startedAt) / 1000))
    tick()
    const interval = window.setInterval(tick, 40)
    return () => window.clearInterval(interval)
  }, [active, autoHold])

  const preview = () => {
    pendingCleanup.current?.()
    const state = useVideoStore.getState()
    if (active) {
      state.clearAutoHold()
      return
    }
    if (takeRunning()) {
      toast('info', 'Finish the narration recording before previewing the sequence')
      return
    }
    const video = state.videoElement
    if (!video) return
    const frame = frameIndexAt(time, state.fps)
    const needsSeek = video.seeking || frameIndexAt(video.currentTime, state.fps) !== frame
    const needsPause = !video.paused
    const cleanup = () => {
      video.removeEventListener('seeked', play)
      video.removeEventListener('pause', play)
      pendingCleanup.current = null
    }
    const play = () => {
      cleanup()
      const current = useVideoStore.getState()
      if (video !== current.videoElement || frameIndexAt(video.currentTime, current.fps) !== frame || takeRunning()) return
      current.setPendingPreview(time)
      current.play()
    }
    pendingCleanup.current = cleanup
    state.clearAutoHold()
    state.cancelFreezeTiming()
    state.shuttleStop()
    if (needsSeek) {
      video.addEventListener('seeked', play)
      state.seek(timeForFrame(frame, state.fps))
    } else if (needsPause) {
      video.addEventListener('pause', play)
    } else {
      play()
    }
  }

  if (steps.length === 0) return null

  const fitHold = () => {
    if (carrier) {
      update(carrier.id, { freezeAuto: true }, { history: true })
    } else {
      const { saveState, syncFrames } = useDrawingStore.getState()
      saveState()
      syncFrames([time], { createFreeze: true })
    }
  }

  return (
    <section className="mt-2 p-2 bg-surface-sunken rounded-lg" aria-label="Teaching sequence">
      <div className="flex flex-wrap items-center gap-2 mb-1 px-1">
        <h2 className="text-xs font-semibold text-text-primary">Teaching sequence</h2>
        <span className="text-xs text-text-tertiary tabular-nums">{formatTimecode(time, fps)} · {hold.toFixed(1)}s hold</span>
        <div className="flex-1" />
        {(needsFreeze || sequence.end > hold) && <Button size="sm" variant="secondary" disabled={carrier?.freezeAuto === true} onClick={fitHold}>{needsFreeze ? 'Add Hold' : 'Fit Hold'}</Button>}
        <Button size="sm" variant="secondary" disabled={!active && needsFreeze} onClick={preview}>
          {active ? <Square size={12} /> : <Play size={12} />}
          {active ? 'Stop preview' : 'Preview sequence'}
        </Button>
      </div>
      {sequence.end > hold && <p className="px-1 pb-1 text-xs text-text-secondary">The hold ends before the sequence finishes.</p>}
      <ol className="max-h-36 overflow-y-auto overflow-x-hidden divide-y divide-border-subtle">
        {steps.map((step, index) => {
          const name = annotationLabel(step)
          const start = sequence.delays.get(step.id) ?? 0
          const pause = sequencePauseSeconds(step.sequencePause)
          const span = sequenceStepSeconds(step)
          const animation = revealKind(step.toolType) === 'none' ? 'fadeIn' : 'drawIn'
          const animationLabel = animation === 'fadeIn' ? 'Fade in' : 'Draw on'
          const shown = active && start <= elapsed
          return (
            <li key={step.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 px-1 text-xs">
              <button
                type="button"
                className="flex min-w-[7rem] w-28 items-center gap-1 text-left rounded text-text-secondary hover:text-text-primary"
                aria-pressed={step.id === selected}
                onClick={() => select(step.id)}
              >
                <span className={`grid w-5 h-5 shrink-0 place-items-center rounded tabular-nums ${shown || step.id === selected ? 'bg-accent text-accent-text' : 'bg-surface-elevated'}`}>{index + 1}</span>
                <span className="truncate capitalize">{name}</span>
              </button>
              <span className="w-10 text-text-tertiary tabular-nums">{start.toFixed(2)}s</span>
              <div className="relative flex-1 min-w-12 h-2 rounded bg-surface-elevated" aria-hidden="true">
                <div className="absolute h-full rounded bg-accent/25" style={{ left: `${start / chartDuration * 100}%`, width: `${(span + pause) / chartDuration * 100}%` }} />
                <div className="absolute h-full min-w-0.5 rounded bg-accent" style={{ left: `${start / chartDuration * 100}%`, width: `${span / chartDuration * 100}%` }} />
                {active && <div className="absolute -top-0.5 h-3 w-px bg-text-primary" style={{ left: `${Math.min(1, elapsed / chartDuration) * 100}%` }} />}
              </div>
              <label className="flex items-center gap-1 whitespace-nowrap text-text-tertiary">
                {animationLabel}
                <TimingInput label={`Step ${index + 1} ${animationLabel.toLowerCase()} seconds`} value={step[animation] ?? 0} max={2} onCommit={(value) => update(step.id, { [animation]: value }, { history: true })} />
              </label>
              <label className="flex items-center gap-1 whitespace-nowrap text-text-tertiary">
                Pause after
                <TimingInput label={`Step ${index + 1} pause after, seconds`} value={pause} max={MAX_SEQUENCE_PAUSE} onCommit={(value) => update(step.id, { sequencePause: value }, { history: true })} />
              </label>
              <div className="flex items-center">
                <IconButton size="sm" variant="subtle" disabled={index === 0} aria-label={`Move step ${index + 1} earlier`} title="Move earlier" onClick={() => move(step.id, -1)}><ArrowUp size={14} /></IconButton>
                <IconButton size="sm" variant="subtle" disabled={index === steps.length - 1} aria-label={`Move step ${index + 1} later`} title="Move later" onClick={() => move(step.id, 1)}><ArrowDown size={14} /></IconButton>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
