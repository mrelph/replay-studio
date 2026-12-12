import { useEffect, useRef, useState } from 'react'
import { Button, toast } from '@/components/ui'
import { useAppStore } from '@/stores/appStore'
import { useVideoStore } from '@/stores/videoStore'
import { editClockFor, useVoiceStore, voiceGeneration } from '@/stores/voiceStore'
import type { VoiceClip } from '@/types/voice'
import { MIN_VOICE_SECONDS } from '@/utils/voiceClips'
import { useMicrophone } from '@/voice/microphone'
import { readRecordingDuration } from '@/voice/takeAudio'
import { takeRunning } from '@/voice/takeRecording'
import { validVoiceSection } from '@/voice/voiceEditing'
import { stopVoice } from '@/voice/voicePlayback'
import { canStartRecording, voiceRecordingRunning } from '@/voice/voiceRecording'
import { useMicrophoneSample } from '@/voice/useMicrophoneSample'

export default function VoiceEditControls({ clip }: { clip: VoiceClip }) {
  const [fromText, setFromText] = useState('0')
  const [toText, setToText] = useState('')
  const sampling = useMicrophone((state) => state.sampling)
  const sample = useMicrophoneSample()
  const seekTarget = useRef(0)
  const from = Number(fromText)
  const to = toText === '' ? clip.duration : Number(toText)
  const rangeValid = validVoiceSection(clip, from, to)
  const canTrim = rangeValid && (from > 0 || to < clip.duration)
  const canSplit = validVoiceSection(clip, 0, from) && validVoiceSection(clip, from, clip.duration)
  const canReplace = rangeValid && to - from >= MIN_VOICE_SECONDS

  useEffect(() => {
    if (sample.phase !== 'requesting' && sample.phase !== 'recording') return
    const video = useVideoStore.getState().videoElement
    const cancel = sample.cancel
    const unsubscribeVideo = useVideoStore.subscribe((state, previous) => {
      if (state.videoElement !== previous.videoElement) cancel()
    })
    const unsubscribeVoice = useVoiceStore.subscribe((state) => {
      if (!state.clips.includes(clip)) cancel()
    })
    const unsubscribeApp = useAppStore.subscribe((state) => { if (state.exportRunning) cancel() })
    const onSeek = () => {
      if (video && Math.abs(video.currentTime - seekTarget.current) > 0.05) cancel()
    }
    video?.addEventListener('play', cancel)
    video?.addEventListener('seeking', onSeek)
    return () => {
      unsubscribeVideo()
      unsubscribeVoice()
      unsubscribeApp()
      video?.removeEventListener('play', cancel)
      video?.removeEventListener('seeking', onSeek)
    }
  }, [clip, sample.phase, sample.cancel])

  function recordSection() {
    const { duration, videoElement, seek } = useVideoStore.getState()
    if (!canReplace || !videoElement || takeRunning() || voiceRecordingRunning() || !canStartRecording()) return
    videoElement.pause()
    seekTarget.current = Math.min(duration, clip.frozen ? clip.startTime : editClockFor(clip)(from).startTime)
    seek(seekTarget.current)
    stopVoice()
    const generation = voiceGeneration()
    const seconds = to - from
    void sample.start(seconds + 0.12, async ({ blob, mime }, isCurrent) => {
      const duration = await readRecordingDuration(blob)
      if (!isCurrent() || generation !== voiceGeneration()) return
      if (duration === null || duration < seconds - 0.04) {
        toast('error', 'Recording ended before the entire section was captured')
        return
      }
      useVoiceStore.getState().replaceSection(clip, from, Math.min(to, from + duration), blob, mime)
    })
  }

  return (
    <div role="group" aria-label="Edit narration" className="flex w-full flex-wrap items-center gap-2 text-xs text-text-secondary">
      <label className="flex items-center gap-1">
        Start (s)
        <input type="number" name="narration-start" min={0} max={clip.duration} step={0.01} value={fromText}
          disabled={sampling} onChange={(event) => setFromText(event.currentTarget.value)}
          className="w-20 rounded border border-border-subtle bg-surface-elevated px-2 py-1 tabular-nums" />
      </label>
      <label className="flex items-center gap-1">
        End (s)
        <input type="number" name="narration-end" min={0} max={clip.duration} step={0.01} value={toText === '' ? clip.duration.toFixed(2) : toText}
          disabled={sampling} onChange={(event) => setToText(event.currentTarget.value)}
          className="w-20 rounded border border-border-subtle bg-surface-elevated px-2 py-1 tabular-nums" />
      </label>
      <Button size="sm" disabled={sampling || !canTrim} onClick={() => {
        stopVoice()
        useVoiceStore.getState().trim(clip.id, from, to)
      }}>Trim to range</Button>
      <Button size="sm" disabled={sampling || !canSplit} onClick={() => {
        stopVoice()
        useVoiceStore.getState().split(clip.id, from)
      }}>Split at start</Button>
      {sample.phase === 'idle' ? (
        <Button size="sm" disabled={sampling || !canReplace} onClick={recordSection}>Re-record range</Button>
      ) : <Button size="sm" onClick={sample.cancel} disabled={sample.phase === 'saving'}>Cancel recording</Button>}
      <span role="status" className="tabular-nums">
        {sample.phase === 'requesting' && 'Waiting for microphone'}
        {sample.phase === 'recording' && `Recording ${Math.max(0, to - from).toFixed(2)} seconds`}
        {sample.phase === 'saving' && 'Checking recording'}
      </span>
    </div>
  )
}
