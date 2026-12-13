import { create } from 'zustand'
import type { PreGameLink } from '@/types/preGame'

// The link belongs to this recording, never a global saved team profile.
export const usePreGameStore = create<{ link?: PreGameLink }>(() => ({ link: undefined }))
