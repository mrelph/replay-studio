import { useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui/Toast'
import { useMicrophone } from './microphone'
import { openMicrophone, startConfiguredVoiceRecorder, voiceRecordingRunning } from './voiceRecording'
import { takeRunning } from './takeRecording'
import type { VoiceRecorder } from './recorder'

type Recording = NonNullable<Awaited<ReturnType<VoiceRecorder['stop']>>>
type Phase = 'idle' | 'requesting' | 'recording' | 'saving'

interface Sample {
  recorder?: VoiceRecorder
  timer?: ReturnType<typeof setTimeout>
  cancelled: boolean
  finishing?: boolean
  complete: (result: Recording, isCurrent: () => boolean) => void | Promise<void>
}

/** Owns one bounded microphone recording for the test or a narration edit. */
export function useMicrophoneSample() {
  const active = useRef<Sample | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')

  function release(sample: Sample) {
    clearTimeout(sample.timer)
    if (active.current !== sample) return
    active.current = null
    useMicrophone.setState({ sampling: false })
  }

  function cancel(sample = active.current) {
    if (!sample) return
    sample.cancelled = true
    clearTimeout(sample.timer)
    if (sample.recorder) {
      sample.recorder.cancel()
      release(sample)
    }
  }

  async function stop(sample = active.current) {
    if (!sample?.recorder || sample.cancelled || sample.finishing) return
    sample.finishing = true
    clearTimeout(sample.timer)
    setPhase('saving')
    const recorder = sample.recorder
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        recorder.stop(),
        new Promise<null>((resolve) => { timeout = setTimeout(() => resolve(null), 5000) }),
      ])
      if (sample.cancelled) return
      if (!result) {
        recorder.cancel()
        toast('error', 'No microphone audio was recorded')
        return
      }
      await sample.complete(result, () => !sample.cancelled && active.current === sample)
    } catch {
      if (!sample.cancelled) toast('error', 'Could not finish the microphone recording')
    } finally {
      clearTimeout(timeout)
      release(sample)
      if (!sample.cancelled) setPhase('idle')
    }
  }

  async function start(seconds: number, complete: Sample['complete']) {
    if (active.current || useMicrophone.getState().sampling || voiceRecordingRunning() || takeRunning()) return
    const sample: Sample = { cancelled: false, complete }
    active.current = sample
    useMicrophone.setState({ sampling: true })
    setPhase('requesting')
    const opened = await openMicrophone(() => startConfiguredVoiceRecorder(() => {
      if (sample.cancelled) return
      cancel(sample)
      setPhase('idle')
      toast('error', 'The microphone disconnected')
    }))
    if (!opened || sample.cancelled) {
      opened?.recorder.cancel()
      release(sample)
      if (!sample.cancelled) setPhase('idle')
      return
    }
    sample.recorder = opened.recorder
    setPhase('recording')
    sample.timer = setTimeout(() => void stop(sample), seconds * 1000)
  }

  useEffect(() => () => {
    const sample = active.current
    if (!sample) return
    sample.cancelled = true
    clearTimeout(sample.timer)
    if (sample.recorder) {
      sample.recorder.cancel()
      active.current = null
      useMicrophone.setState({ sampling: false })
    }
  }, [])

  return {
    phase,
    start,
    stop: () => void stop(),
    cancel: () => { cancel(); setPhase('idle') },
  }
}
