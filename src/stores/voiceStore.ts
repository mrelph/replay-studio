import { create } from 'zustand'
import { useDrawingStore, registerUndoExtra } from './drawingStore'
import { useVideoStore } from './videoStore'
import type { VoiceClip, VoiceDuck } from '@/types/voice'
import { frozenVoiceAt, takeRange, voiceAudioKey } from '@/utils/voiceClips'
import { frameIndexAt } from '@/utils/frames'
import { setVoiceAudio } from '@/voice/voiceAudio'

const DUCK_KEY = 'replay-studio-voice-duck'

function readDuck(): VoiceDuck {
  try {
    const stored = localStorage.getItem(DUCK_KEY)
    return stored === 'off' || stored === 'full' || stored === 'low' ? stored : 'low'
  } catch {
    return 'low'
  }
}

// Bumped by replaceAll (new video, project load): work begun before it must not land in the new clips.
let generation = 0
export function voiceGeneration(): number {
  return generation
}

/** Runs `apply` now, or once an undo/redo restore has finished: the restore overwrites clips, and saveState skips while it runs. Dropped if replaceAll runs meanwhile. */
function afterRestore(apply: () => void, since = generation) {
  if (since !== generation) return
  if (!useDrawingStore.getState().isRestoring) {
    apply()
    return
  }
  const unsubscribe = useDrawingStore.subscribe((state) => {
    if (state.isRestoring) return
    unsubscribe()
    // The restore puts back its clips right after clearing isRestoring.
    queueMicrotask(() => afterRestore(apply, since))
  })
}

interface VoiceState {
  clips: VoiceClip[]
  selectedId: string | null
  duck: VoiceDuck
  add: (clip: VoiceClip, audio: Blob) => void
  addTake: (pieces: VoiceClip[], audio: Blob) => void
  remove: (id: string) => void
  removeTake: (takeId: string) => void
  select: (id: string | null) => void
  setDuck: (duck: VoiceDuck) => void
  replaceAll: (clips: VoiceClip[]) => void
}

export const useVoiceStore = create<VoiceState>((set, get) => ({
  clips: [],
  selectedId: null,
  duck: readDuck(),

  add: (clip, audio) =>
    afterRestore(() => {
      const state = get()
      const { fps } = useVideoStore.getState()
      const replaced = clip.frozen ? frozenVoiceAt(state.clips, clip.startTime, fps) : undefined
      useDrawingStore.getState().saveState()
      setVoiceAudio(clip.id, audio)
      const clips = [...state.clips.filter((c) => c !== replaced), clip].sort((a, b) => a.startTime - b.startTime)
      set({ clips, selectedId: replaced && state.selectedId === replaced.id ? null : state.selectedId })
    }),

  addTake: (pieces, audio) =>
    afterRestore(() => {
      if (pieces.length === 0) return
      const state = get()
      const { start, end } = takeRange(pieces)
      const { fps } = useVideoStore.getState()
      const frozenFrames = new Set(pieces.filter((p) => p.frozen).map((p) => frameIndexAt(p.startTime, fps)))
      const overlaps = (c: VoiceClip) =>
        c.frozen
          ? (c.startTime >= start && c.startTime <= end) || frozenFrames.has(frameIndexAt(c.startTime, fps))
          : c.startTime <= end && c.startTime + c.duration >= start
      const dropped = state.clips.filter(overlaps)
      useDrawingStore.getState().saveState()
      setVoiceAudio(voiceAudioKey(pieces[0]), audio)
      const kept = state.clips.filter((c) => !overlaps(c))
      const clips = [...kept, ...pieces].sort((a, b) => a.startTime - b.startTime)
      set({ clips, selectedId: dropped.some((c) => c.id === state.selectedId) ? null : state.selectedId })
    }),

  remove: (id) =>
    afterRestore(() => {
      const state = get()
      if (!state.clips.some((c) => c.id === id)) return
      useDrawingStore.getState().saveState()
      set({
        clips: state.clips.filter((c) => c.id !== id),
        selectedId: state.selectedId === id ? null : state.selectedId,
      })
    }),

  removeTake: (takeId) =>
    afterRestore(() => {
      const state = get()
      const gone = state.clips.filter((c) => c.take?.id === takeId)
      if (gone.length === 0) return
      useDrawingStore.getState().saveState()
      set({
        clips: state.clips.filter((c) => c.take?.id !== takeId),
        selectedId: gone.some((c) => c.id === state.selectedId) ? null : state.selectedId,
      })
    }),

  select: (id) => set({ selectedId: id }),

  setDuck: (duck) => {
    try {
      localStorage.setItem(DUCK_KEY, duck)
    } catch {
      /* storage unavailable */
    }
    set({ duck })
  },

  replaceAll: (clips) => {
    generation += 1
    set({ clips: [...clips].sort((a, b) => a.startTime - b.startTime), selectedId: null })
  },
}))

registerUndoExtra('voice', {
  capture: () => useVoiceStore.getState().clips,
  restore: (value) => {
    const clips = value as VoiceClip[]
    useVoiceStore.setState((state) => ({
      clips,
      selectedId: clips.some((c) => c.id === state.selectedId) ? state.selectedId : null,
    }))
  },
})
