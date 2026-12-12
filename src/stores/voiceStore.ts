import { create } from 'zustand'
import { useDrawingStore, registerUndoExtra } from './drawingStore'
import { useVideoStore } from './videoStore'
import { useSpeedStore } from './speedStore'
import type { AudioMixLevels, VoiceClip, VoiceDuck } from '@/types/voice'
import { frozenVoicesAt, newVoiceClipId, takeRange, voiceAudioKey } from '@/utils/voiceClips'
import { frameIndexAt } from '@/utils/frames'
import { getVoiceAudio, setVoiceAudio } from '@/voice/voiceAudio'
import { decodeTakeAudio } from '@/voice/takeAudio'
import { replaceVoiceSection, sliceVoice, validVoiceSection, voiceEditClock } from '@/voice/voiceEditing'

const DUCK_KEY = 'replay-studio-voice-duck'
const LEVELS_KEY = 'replay-studio-audio-mix'

function mixLevel(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1
}

function readMixLevels(): AudioMixLevels {
  try {
    const stored = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? '{}')
    return { game: mixLevel(stored.game), narration: mixLevel(stored.narration) }
  } catch {
    return { game: 1, narration: 1 }
  }
}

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
  mixLevels: AudioMixLevels
  add: (clip: VoiceClip, audio: Blob) => void
  addTake: (pieces: VoiceClip[], audio: Blob) => void
  remove: (id: string) => void
  removeTake: (takeId: string) => void
  trim: (id: string, from: number, to: number) => void
  split: (id: string, at: number) => void
  replaceSection: (expected: VoiceClip, from: number, to: number, audio: Blob, mime: string) => void
  select: (id: string | null) => void
  setDuck: (duck: VoiceDuck) => void
  setMixLevel: (channel: keyof AudioMixLevels, gain: number) => void
  resetMixDefaults: () => void
  replaceAll: (clips: VoiceClip[]) => void
}

function warmRecording(clip: VoiceClip): void {
  const key = voiceAudioKey(clip)
  const blob = getVoiceAudio(key)
  if (blob) void decodeTakeAudio(key, blob)
}

function commitEdit(original: VoiceClip, pieces: VoiceClip[], selectedId = original.id) {
  useDrawingStore.getState().saveState()
  const clips = useVoiceStore.getState().clips.flatMap((clip) => clip === original ? pieces : [clip])
    .sort((a, b) => a.startTime - b.startTime || (a.take?.holdOffset ?? 0) - (b.take?.holdOffset ?? 0))
  pieces.forEach(warmRecording)
  useVoiceStore.setState({ clips, selectedId })
}

export function editClockFor(clip: VoiceClip) {
  return voiceEditClock(clip, useVideoStore.getState(), useDrawingStore.getState().annotations,
    useVoiceStore.getState().clips, useSpeedStore.getState().regions)
}

export const useVoiceStore = create<VoiceState>((set, get) => ({
  clips: [],
  selectedId: null,
  duck: readDuck(),
  mixLevels: readMixLevels(),

  add: (clip, audio) =>
    afterRestore(() => {
      const state = get()
      const { fps } = useVideoStore.getState()
      const replaced = clip.frozen ? frozenVoicesAt(state.clips, clip.startTime, fps) : []
      useDrawingStore.getState().saveState()
      setVoiceAudio(clip.id, audio)
      const clips = [...state.clips.filter((c) => !replaced.includes(c)), clip].sort((a, b) => a.startTime - b.startTime)
      set({ clips, selectedId: replaced.some((c) => c.id === state.selectedId) ? null : state.selectedId })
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

  trim: (id, from, to) => afterRestore(() => {
    const clip = get().clips.find((candidate) => candidate.id === id)
    if (!clip || !validVoiceSection(clip, from, to) || (from === 0 && to === clip.duration)) return
    const trimmed = sliceVoice(clip, from, to, clip.id, editClockFor(clip)(from))
    if (clip.frozen && trimmed.take) trimmed.take.holdOffset = clip.take?.holdOffset ?? 0
    commitEdit(clip, [trimmed])
  }),

  split: (id, at) => afterRestore(() => {
    const clip = get().clips.find((candidate) => candidate.id === id)
    if (!clip || !validVoiceSection(clip, 0, at) || !validVoiceSection(clip, at, clip.duration)) return
    const right = sliceVoice(clip, at, clip.duration, newVoiceClipId(), editClockFor(clip)(at))
    commitEdit(clip, [sliceVoice(clip, 0, at), right], right.id)
  }),

  replaceSection: (expected, from, to, audio, mime) => afterRestore(() => {
    if (!get().clips.includes(expected) || !validVoiceSection(expected, from, to) || !audio.size) return
    const section = replaceVoiceSection(expected, from, to, mime, editClockFor(expected))
    setVoiceAudio(voiceAudioKey(section.target), audio)
    commitEdit(expected, section.clips)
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

  setMixLevel: (channel, gain) => {
    const mixLevels = { ...get().mixLevels, [channel]: mixLevel(gain) }
    try {
      localStorage.setItem(LEVELS_KEY, JSON.stringify(mixLevels))
    } catch {
      /* storage unavailable */
    }
    set({ mixLevels })
  },

  resetMixDefaults: () => set({ duck: readDuck(), mixLevels: readMixLevels() }),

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
