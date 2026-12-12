import { create } from 'zustand'
import { registerUndoExtra, useDrawingStore } from './drawingStore'
import { readCamera, type CameraKey } from '@/utils/camera'

interface CameraState {
  keys: CameraKey[]
  preview: CameraKey | null
  setPreview: (pose: CameraKey | null) => void
  edit: (keys: CameraKey[]) => void
  replaceAll: (keys: CameraKey[]) => void
}

export const useCameraStore = create<CameraState>((set, get) => ({
  keys: [],
  preview: null,
  setPreview: preview => set({ preview }),
  replaceAll: keys => set({ keys: readCamera(keys), preview: null }),
  edit: keys => {
    useDrawingStore.getState().saveState()
    get().replaceAll(keys)
  },
}))

registerUndoExtra('camera', {
  capture: () => useCameraStore.getState().keys,
  restore: value => useCameraStore.setState({ keys: readCamera(value), preview: null }),
})
