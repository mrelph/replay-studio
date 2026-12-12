import { create } from 'zustand'

interface MicrophonePreferences {
  deviceId: string
  noiseReduction: boolean
  leveling: boolean
}

const KEY = 'replay-studio-microphone'
const defaults = { deviceId: '', noiseReduction: true, leveling: true }

function readPreferences(): MicrophonePreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return {
      deviceId: typeof stored.deviceId === 'string' ? stored.deviceId : defaults.deviceId,
      noiseReduction: typeof stored.noiseReduction === 'boolean' ? stored.noiseReduction : defaults.noiseReduction,
      leveling: typeof stored.leveling === 'boolean' ? stored.leveling : defaults.leveling,
    }
  } catch {
    return defaults
  }
}

export const useMicrophone = create<{
  preferences: MicrophonePreferences
  sampling: boolean
  level: number | null
  configure: (changes: Partial<MicrophonePreferences>) => void
}>((set, get) => ({
  preferences: readPreferences(),
  sampling: false,
  level: null,
  configure: (changes) => {
    const preferences = { ...get().preferences, ...changes }
    try {
      localStorage.setItem(KEY, JSON.stringify(preferences))
    } catch {
      /* storage unavailable */
    }
    set({ preferences })
  },
}))

export function microphoneConstraints(preferences = useMicrophone.getState().preferences): MediaTrackConstraints {
  const { deviceId, noiseReduction, leveling } = preferences
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    noiseSuppression: noiseReduction,
    autoGainControl: leveling,
  }
}

let currentMeter: object | null = null

/** Measures the actual capture stream without monitoring it through the speakers. */
export function monitorMicrophone(stream: MediaStream, existing?: AudioContext): () => void {
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let analyser: AnalyserNode | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const meter = {}
  const release = () => {
    clearInterval(timer)
    source?.disconnect()
    analyser?.disconnect()
    if (context && !existing) void context.close().catch(() => {})
    if (currentMeter === meter) {
      currentMeter = null
      useMicrophone.setState({ level: null })
    }
  }
  try {
    context = existing ?? new AudioContext()
    source = context.createMediaStreamSource(stream)
    analyser = context.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    const node = analyser
    const samples = new Float32Array(node.fftSize)
    currentMeter = meter
    useMicrophone.setState({ level: 0 })
    void context.resume().catch(() => {})
    timer = setInterval(() => {
      if (currentMeter !== meter) return
      node.getFloatTimeDomainData(samples)
      let peak = 0
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
      const db = 20 * Math.log10(peak)
      useMicrophone.setState({ level: Math.round(Math.max(0, Math.min(1, (db + 60) / 60)) * 100) })
    }, 50)
  } catch {
    release()
    return () => {}
  }
  return release
}
