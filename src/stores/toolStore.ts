import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_TEAM_COLORS, graphicsPreset, type GraphicsPresetId, type TeamColors } from '@/utils/graphicsPresets'
import type { AnnotationStyle } from '@/utils/annotationStyle'
import type { StayPreset } from '@/utils/stayPreset'
import type { LineDash } from '@/utils/lineDash'
import { DEFAULT_TEXT_FORMAT, type TextFormat } from '@/utils/textFormat'

export type ToolType =
  | 'select'
  | 'pen'
  | 'line'
  | 'arrow'
  | 'arc-arrow'
  | 'pass'
  | 'rectangle'
  | 'circle'
  | 'text'
  | 'spotlight'
  | 'magnifier'
  | 'tracker'
  | 'laser'
  | 'erase'
  | 'ring'
  | 'badge'
  | 'zone'
  | 'callout'
  | 'passing-corridor'
  | 'defensive-triangle'
  | 'route-comparison'

interface ToolState {
  currentTool: ToolType
  strokeColor: string
  fillColor: string
  strokeWidth: number
  textFormat: TextFormat
  isDrawing: boolean
  annotationStyle: AnnotationStyle
  stayPreset: StayPreset
  lineDash: LineDash
  graphicsPresetId: GraphicsPresetId
  teamColors: TeamColors
  personalTeamColors?: TeamColors
  badgeNumber: string

  // Actions
  setGraphicsPreset: (id: GraphicsPresetId) => void
  setTeamScope: (scoped: boolean) => void
  setTeamColor: (index: 0 | 1, color: string) => void
  setBadgeNumber: (number: string) => void
  setCurrentTool: (tool: ToolType) => void
  setStrokeColor: (color: string) => void
  setFillColor: (color: string) => void
  setStrokeWidth: (width: number) => void
  setTextFormat: (changes: Partial<TextFormat>) => void
  setIsDrawing: (drawing: boolean) => void
  setAnnotationStyle: (style: AnnotationStyle) => void
  setStayPreset: (preset: StayPreset) => void
  setLineDash: (lineDash: LineDash) => void
  toggleLineDash: () => void
}

export const useToolStore = create<ToolState>()(persist((set) => ({
  currentTool: 'select',
  strokeColor: '#3DF3A6',
  fillColor: 'transparent',
  strokeWidth: 6,
  textFormat: DEFAULT_TEXT_FORMAT,
  isDrawing: false,
  annotationStyle: 'outline',
  stayPreset: 1.5,
  lineDash: 'solid',
  graphicsPresetId: 'broadcast',
  teamColors: DEFAULT_TEAM_COLORS,
  badgeNumber: '1',

  setGraphicsPreset: (id) => set((state) => {
    const preset = graphicsPreset(id, state.teamColors)
    return { graphicsPresetId: id, strokeColor: preset.colors[0], strokeWidth: preset.width, annotationStyle: preset.style, lineDash: preset.line }
  }),
  setTeamScope: (scoped) => set((state) => {
    if (scoped) return state.personalTeamColors ? state : { personalTeamColors: state.teamColors }
    if (!state.personalTeamColors) return state
    const { personalTeamColors, graphicsPresetId, strokeColor, teamColors } = state
    const index = teamColors.indexOf(strokeColor)
    return {
      personalTeamColors: undefined,
      teamColors: personalTeamColors,
      strokeColor: graphicsPresetId === 'team' && index >= 0 ? personalTeamColors[index] : strokeColor,
    }
  }),
  setTeamColor: (index, color) => {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return
    set((state) => {
      const nextColor = color.toUpperCase()
      const teamColors: TeamColors = [...state.teamColors]
      teamColors[index] = nextColor
      // A primary or accent swatch being used for drawing follows that team color.
      const strokeColor = state.graphicsPresetId === 'team' && state.strokeColor === state.teamColors[index]
        ? nextColor
        : state.strokeColor
      return { teamColors, strokeColor }
    })
  },
  setBadgeNumber: (badgeNumber) => {
    if (/^[0-9]{1,3}$/.test(badgeNumber)) set({ badgeNumber })
  },
  setCurrentTool: (tool) => set({ currentTool: tool }),
  setStrokeColor: (color) => set({ strokeColor: color }),
  setFillColor: (color) => set({ fillColor: color }),
  setStrokeWidth: (width) => set({ strokeWidth: width }),
  setTextFormat: (changes) => set((state) => ({ textFormat: { ...state.textFormat, ...changes } })),
  setIsDrawing: (drawing) => set({ isDrawing: drawing }),
  setAnnotationStyle: (style) => set({ annotationStyle: style }),
  setStayPreset: (preset) => set({ stayPreset: preset }),
  setLineDash: (lineDash) => set({ lineDash }),
  toggleLineDash: () => set((state) => ({ lineDash: state.lineDash === 'dashed' ? 'solid' : 'dashed' })),
}), {
  name: 'replay-studio-team-graphics',
  partialize: (state) => ({ teamColors: state.personalTeamColors ?? state.teamColors }),
}))

// Broadcast-standard color palette (desaturated, brightness-balanced)
export const PRESET_COLORS = [
  '#FF3B30', // Red (Apple/ESPN standard)
  '#FF9500', // Orange
  '#FFCC00', // Yellow
  '#34C759', // Green
  '#00C7BE', // Teal
  '#007AFF', // Blue (broadcast blue)
  '#AF52DE', // Purple
  '#FF2D55', // Pink
  '#FFFFFF', // White
  '#1C1C1E', // Near-black
]

export const STROKE_WIDTHS = [2, 4, 6, 8, 12, 16]
