import { create } from 'zustand'
import { registerUndoExtra } from './drawingStore'
import { useToolStore } from './toolStore'
import type { AnnotationStyle } from '@/utils/annotationStyle'

export type GraphicsStyle = 'broadcast' | 'coaching' | 'minimal'
export interface GraphicsKit {
  style: GraphicsStyle
  team: string
  primary: string
  accent: string
  logo: string
}

export const looks: Record<GraphicsStyle, { name: string; ink: AnnotationStyle; width: number; fill: number; description: string }> = {
  broadcast: { name: 'Broadcast', ink: 'glow', width: 6, fill: 0.18, description: 'Bright edges and a soft glow' },
  coaching: { name: 'Coaching', ink: 'outline', width: 8, fill: 0.26, description: 'Bold lines and clear zones' },
  minimal: { name: 'Minimal', ink: 'clean', width: 4, fill: 0.07, description: 'Fine lines and subtle fills' },
}

export function initialKit(): GraphicsKit {
  const [primary, accent] = useToolStore.getState().teamColors
  return { style: 'broadcast', primary, accent, team: '', logo: '' }
}

export function isLogo(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 400000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value)
}

export function readKit(input: unknown): GraphicsKit | undefined {
  if (!input || typeof input !== 'object') return
  const { style, primary, accent, team, logo } = input as GraphicsKit
  if (typeof style !== 'string' || !Object.prototype.hasOwnProperty.call(looks, style) ||
    ![primary, accent].every(color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) return
  return { style, primary, accent, team: typeof team === 'string' ? team.slice(0, 48) : '', logo: isLogo(logo) ? logo : '' }
}

interface GraphicsState {
  kit: GraphicsKit
  configured: boolean
  teamRevision: number
  advanceTeamRevision: () => void
  load: (kit?: GraphicsKit) => void
}

// The project kit and the toolbar's Team preset share their ink colors.
// User-chosen colors in the other drawing presets remain independent.
export const useGraphicsStore = create<GraphicsState>((set, get) => ({
  kit: initialKit(),
  configured: false,
  teamRevision: 0,
  advanceTeamRevision: () => set(({ teamRevision }) => ({ teamRevision: teamRevision + 1 })),
  load: kit => {
    if (kit) {
      const look = looks[kit.style]
      useToolStore.setState({
        graphicsPresetId: 'team', teamColors: [kit.primary, kit.accent],
        strokeColor: kit.primary, strokeWidth: look.width, annotationStyle: look.ink, lineDash: 'solid',
      })
    } else if (get().configured) {
      useToolStore.getState().setGraphicsPreset('broadcast')
    }
    set({ kit: kit ?? initialKit(), configured: !!kit })
  },
}))

registerUndoExtra('graphics', {
  capture: () => {
    const { kit, configured, teamRevision } = useGraphicsStore.getState()
    const { graphicsPresetId, teamColors, strokeColor, strokeWidth, annotationStyle, lineDash } = useToolStore.getState()
    return { kit, configured, teamRevision, tools: { graphicsPresetId, teamColors, strokeColor, strokeWidth, annotationStyle, lineDash } }
  },
  restore: value => {
    const saved = value as Pick<GraphicsState, 'kit' | 'configured' | 'teamRevision'> & { tools: Partial<ReturnType<typeof useToolStore.getState>> }
    const { kit, configured, teamRevision } = useGraphicsStore.getState()
    // A canvas edit can be undone across a team switch without restoring the previous team's kit.
    if (saved.teamRevision !== teamRevision) return
    if (kit === saved.kit && configured === saved.configured) return
    useToolStore.setState(saved.tools)
    useGraphicsStore.setState({ kit: saved.kit, configured: saved.configured })
  },
})
