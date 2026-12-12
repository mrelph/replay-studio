import { useEffect, useState } from 'react'
import type { VoiceClip } from '@/types/voice'
import { voiceAudioKey } from '@/utils/voiceClips'
import { getVoiceAudio } from '@/voice/voiceAudio'
import { decodeTakeAudio } from '@/voice/takeAudio'

// A frozen recording occupies one source frame. Show its waveform on its
// own audio clock in the inspector, never stretched across later footage.
export default function VoiceWaveform({ clip }: { clip: VoiceClip }) {
  const [path, setPath] = useState('')
  const key = voiceAudioKey(clip)
  const offset = clip.take?.offset ?? 0
  const duration = clip.duration

  useEffect(() => {
    setPath('')
    const blob = getVoiceAudio(key)
    if (!blob || !duration) return
    let cancelled = false
    void decodeTakeAudio(key, blob).then(buffer => {
      if (!buffer || cancelled) return
      const samples = buffer.getChannelData(0)
      const start = Math.round(offset * buffer.sampleRate)
      const end = Math.min(samples.length, start + Math.round(duration * buffer.sampleRate))
      if (end <= start) return
      const columns = 256
      const step = (end - start) / columns
      let waveform = ''
      for (let i = 0; i < columns; i++) {
        let peak = 0
        const stop = Math.floor(start + (i + 1) * step)
        for (let j = Math.floor(start + i * step); j < stop; j++) {
          peak = Math.max(peak, Math.abs(samples[j]))
        }
        const height = Math.max(0.5, 15 * Math.sqrt(peak))
        waveform += `M${i} ${16 - height}v${2 * height}`
      }
      setPath(waveform)
    })
    return () => { cancelled = true }
  }, [key, offset, duration])

  return path ? (
    <svg role="img" aria-label="Selected narration waveform" viewBox="0 0 256 32"
      className="h-8 flex-auto w-32 text-accent" preserveAspectRatio="none">
      <path d={path} stroke="currentColor" strokeWidth="0.8" />
    </svg>
  ) : null
}
