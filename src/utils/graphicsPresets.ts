import type { AnnotationStyle } from './annotationStyle'
import type { LineDash } from './lineDash'

export type GraphicsPresetId = 'broadcast' | 'ice' | 'tactical' | 'teaching' | 'team'

export interface GraphicsPreset {
  label: string
  colors: readonly [string, string, string]
  width: number
  style: AnnotationStyle
  line: LineDash
  ringDepth: number
  ringFill: number
  zoneFill: number
  arrowHead: number
}

export type TeamColors = [primary: string, accent: string]

export const DEFAULT_TEAM_COLORS: TeamColors = ['#3DF3A6', '#9CBCE0']

export const GRAPHICS_PRESETS: Record<GraphicsPresetId, GraphicsPreset> = {
  broadcast: {
    label: 'Broadcast', colors: ['#3DF3A6', '#9CBCE0', '#FFB21A'], width: 6,
    style: 'outline', line: 'solid', ringDepth: 0.38, ringFill: 0.14, zoneFill: 0.18, arrowHead: 4.5,
  },
  ice: {
    label: 'Ice', colors: ['#2569DA', '#9CBCE0', '#FF5F00'], width: 6,
    style: 'outline', line: 'solid', ringDepth: 0.31, ringFill: 0.12, zoneFill: 0.15, arrowHead: 4.3,
  },
  tactical: {
    label: 'Tactical', colors: ['#FFB21A', '#FF5F00', '#9CBCE0'], width: 4,
    style: 'outline', line: 'dashed', ringDepth: 0.32, ringFill: 0.10, zoneFill: 0.12, arrowHead: 4.2,
  },
  teaching: {
    label: 'Teaching', colors: ['#FF5F00', '#FFB21A', '#3DF3A6'], width: 8,
    style: 'outline', line: 'solid', ringDepth: 0.43, ringFill: 0.19, zoneFill: 0.22, arrowHead: 5,
  },
  team: {
    label: 'Team', colors: [...DEFAULT_TEAM_COLORS, '#F3F7FC'], width: 6,
    style: 'outline', line: 'solid', ringDepth: 0.38, ringFill: 0.14, zoneFill: 0.18, arrowHead: 4.5,
  },
}

export function graphicsPreset(id: GraphicsPresetId, team: TeamColors): GraphicsPreset {
  const preset = GRAPHICS_PRESETS[id]
  return id === 'team' ? { ...preset, colors: [...team, preset.colors[2]] } : preset
}
