import { create } from 'zustand'

interface WaveformState {
  amplitudes: Float32Array | null
  secondsPerPeak: number
  isLoading: boolean
  error: string | null
  decodeAudio: (sourcePath: string) => Promise<void>
  reset: () => void
}

const empty = {
  amplitudes: null,
  secondsPerPeak: 0,
  isLoading: false,
  error: null,
}

export const useWaveformStore = create<WaveformState>((set, get) => {
  let requestId: string | null = null
  return {
    ...empty,
    decodeAudio: async (sourcePath) => {
      get().reset()
      const api = window.electronAPI
      if (!api) return

      const id = crypto.randomUUID()
      requestId = id
      set({ isLoading: true })
      try {
        const result = await api.getSourceWaveform(sourcePath, id)
        if (requestId !== id) return
        if ('error' in result) set({ error: result.error })
        else set({ amplitudes: result.peaks, secondsPerPeak: result.secondsPerPeak })
      } catch (error) {
        if (requestId === id) set({ error: error instanceof Error ? error.message : 'Could not read source audio' })
      } finally {
        if (requestId === id) {
          requestId = null
          set({ isLoading: false })
        }
      }
    },

    reset: () => {
      if (requestId) void window.electronAPI?.cancelMediaPreview(requestId).catch(() => {})
      requestId = null
      set(empty)
    },
  }
})
