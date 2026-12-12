import { useGraphicsStore, looks } from '@/stores/graphicsStore'
import { useToolStore } from '@/stores/toolStore'
import { graphicsPreset } from '@/utils/graphicsPresets'
import type { ToolContext } from './types'

/**
 * Context for a tool module. Colour, width, style and text format are read from
 * the store when the tool reads them, so a change mid-gesture (even one a tool
 * finishes later, like a callout's typing) applies to the shape in progress.
 */
export function liveToolContext(canvas: fabric.Canvas, commit: ToolContext['commit'], setHint?: ToolContext['setHint']): ToolContext {
  return {
    canvas,
    commit,
    setHint,
    get color() { return useToolStore.getState().strokeColor },
    get strokeWidth() { return useToolStore.getState().strokeWidth },
    get style() { return useToolStore.getState().annotationStyle },
    get textFormat() { return useToolStore.getState().textFormat },
    get graphics() {
      const { graphicsPresetId, teamColors } = useToolStore.getState()
      const preset = graphicsPreset(graphicsPresetId, teamColors)
      const { configured, kit } = useGraphicsStore.getState()
      if (!configured || graphicsPresetId !== 'team') return preset
      const { fill } = looks[kit.style]
      return { ...preset, ringFill: fill, zoneFill: fill }
    },
    get lineDash() { return useToolStore.getState().lineDash },
    get badgeNumber() { return useToolStore.getState().badgeNumber },
  }
}
