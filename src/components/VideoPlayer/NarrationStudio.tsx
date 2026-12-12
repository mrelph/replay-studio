import { useEffect, useState } from 'react'
import { Mic, Settings2 } from 'lucide-react'
import { Button, IconButton, Modal, Select, Slider } from '@/components/ui'
import { VoiceDuckSelect } from '@/components/Timeline/VoiceLane'
import { useVoiceStore } from '@/stores/voiceStore'
import { useMicrophone } from '@/voice/microphone'
import { useTakeRecording } from '@/voice/takeRecording'
import { useVoiceRecording } from '@/voice/voiceRecording'
import { useMicrophoneSample } from '@/voice/useMicrophoneSample'

function MicrophoneMeter({ compact = false }: { compact?: boolean }) {
  const level = useMicrophone((state) => state.level)
  if (compact && level === null) return null
  return (
    <div className={`flex min-w-0 items-center gap-2 ${compact ? 'w-16' : 'w-full'}`}>
      {compact && <Mic size={12} className="shrink-0 text-text-secondary" aria-hidden="true" />}
      <meter aria-label="Microphone level" min={0} max={100} value={level ?? 0}
        low={20} high={95} optimum={75} className="w-full h-2.5" />
    </div>
  )
}

function NarrationStudioSettings() {
  const preferences = useMicrophone((state) => state.preferences)
  const configure = useMicrophone((state) => state.configure)
  const sampling = useMicrophone((state) => state.sampling)
  const recording = useVoiceRecording((state) => state.recording !== null)
  const taking = useTakeRecording((state) => state.take !== null || state.finalizing)
  const mixLevels = useVoiceStore((state) => state.mixLevels)
  const setMixLevel = useVoiceStore((state) => state.setMixLevel)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [testAudio, setTestAudio] = useState<Blob | null>(null)
  const [testUrl, setTestUrl] = useState<string | null>(null)
  const sample = useMicrophoneSample()
  const disabled = sampling || recording || taking
  const missingDevice = preferences.deviceId && !devices.some((device) => device.deviceId === preferences.deviceId)

  useEffect(() => {
    if (!testAudio) return
    const url = URL.createObjectURL(testAudio)
    setTestUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [testAudio])

  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media) return
    let closed = false
    const refresh = () => void media.enumerateDevices().then((entries) => {
      if (!closed) setDevices(entries.filter((entry) => entry.kind === 'audioinput' && entry.deviceId !== 'default'))
    }).catch(() => {})
    refresh()
    media.addEventListener('devicechange', refresh)
    return () => {
      closed = true
      media.removeEventListener('devicechange', refresh)
    }
  }, [sample.phase])

  return (
    <div className="space-y-5 px-6 py-5">
      <section aria-label="Recording" className="space-y-3">
        <label className="block text-sm font-medium text-text-primary">
          Microphone
          <Select value={preferences.deviceId} disabled={disabled} className="mt-1 block w-full"
            onChange={(event) => configure({ deviceId: event.currentTarget.value })}>
            <option value="">System default</option>
            {missingDevice && <option value={preferences.deviceId}>Previously selected microphone</option>}
            {devices.filter((device) => device.deviceId).map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>
            ))}
          </Select>
        </label>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-text-secondary">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={preferences.noiseReduction} disabled={disabled}
              onChange={(event) => configure({ noiseReduction: event.currentTarget.checked })} />
            Noise reduction
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={preferences.leveling} disabled={disabled}
              onChange={(event) => configure({ leveling: event.currentTarget.checked })} />
            Voice leveling
          </label>
        </div>
        <MicrophoneMeter />
        <div className="flex items-center gap-3">
          {sample.phase === 'recording' ? (
            <Button size="sm" onClick={sample.stop}>Finish test</Button>
          ) : (
            <Button size="sm" disabled={disabled} onClick={() => {
              setTestAudio(null)
              setTestUrl(null)
              void sample.start(5, ({ blob }) => setTestAudio(blob))
            }}>Test microphone</Button>
          )}
          <span role="status" className="text-xs text-text-secondary">
            {sample.phase === 'requesting' && 'Waiting for microphone'}
            {sample.phase === 'recording' && 'Speak for up to five seconds'}
            {sample.phase === 'saving' && 'Preparing test playback'}
          </span>
        </div>
        {testUrl && <audio controls src={testUrl} aria-label="Microphone test playback" className="w-full" />}
      </section>

      <section aria-label="Audio mix" className="space-y-3 border-t border-border-subtle pt-4">
        <h3 className="text-sm font-semibold text-text-primary">Preview and export mix</h3>
        {(['game', 'narration'] as const).map((channel) => (
          <label key={channel} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-2 text-sm text-text-secondary">
            <span>{channel === 'game' ? 'Game audio' : 'Narration'}</span>
            <Slider min={0} max={100} value={Math.round(mixLevels[channel] * 100)}
              aria-label={channel === 'game' ? 'Game audio volume' : 'Narration volume'}
              onChange={(event) => setMixLevel(channel, Number(event.currentTarget.value) / 100)} />
            <span className="text-right tabular-nums">{Math.round(mixLevels[channel] * 100)}%</span>
          </label>
        ))}
        <VoiceDuckSelect />
      </section>
    </div>
  )
}

export default function NarrationStudio() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton onClick={() => setOpen(true)} title="Narration settings" aria-label="Narration settings" size="sm">
        <Settings2 className="h-4 w-4" />
      </IconButton>
      <MicrophoneMeter compact />
      <Modal open={open} onClose={() => setOpen(false)} title="Narration studio">
        {open && <NarrationStudioSettings />}
      </Modal>
    </>
  )
}
