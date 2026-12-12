import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ToolType } from './toolStore'

export const workspaces = ['Review', 'Teach', 'Produce', 'Library'] as const
export type Workspace = typeof workspaces[number]
export const panels = ['clips', 'graphics', 'layers', 'camera', 'production', 'library'] as const
export type Panel = typeof panels[number]
interface Layout {
  panel: Panel | null
  width: number
  collapsed: boolean
  height: number | null
  filmstrip: boolean
}
type Layouts = Record<Workspace, Layout>
const defaults = (panel: Panel, width: number, collapsed = false): Layout =>
  ({ panel, width, height: null, collapsed, filmstrip: false })
const layouts: Layouts = {
  Review: defaults('clips', 350),
  Teach: defaults('graphics', 324),
  Produce: defaults('production', 340),
  Library: defaults('library', 392, true),
}
export const inspectorWidth = (width: number) => Math.max(300, Math.min(560, Math.round(width)))
interface WorkspaceState {
  workspace: Workspace
  layouts: Layouts
  favorites: ToolType[]
  switchTo: (workspace: Workspace) => void
  adjust: (changes: Partial<Layout>) => void
  reset: () => void
  favorite: (tool: ToolType) => void
}
export const useWorkspaceStore = create<WorkspaceState>()(persist((set) => ({
  workspace: 'Review', layouts, favorites: [],
  switchTo: workspace => set({ workspace }),
  adjust: changes => set(state => {
    const { workspace, layouts } = state
    const layout = { ...layouts[workspace], ...changes }
    layout.width = inspectorWidth(layout.width)
    return { layouts: { ...layouts, [workspace]: layout } }
  }),
  reset: () => set(state => ({ layouts: { ...state.layouts, [state.workspace]: layouts[state.workspace] } })),
  favorite: tool => set(({ favorites }) => ({
    favorites: favorites.includes(tool) ? favorites.filter(t => t !== tool) : [...favorites, tool],
  })),
}), { name: 'replay-studio-workspaces' }))

export function useLayout() {
  return useWorkspaceStore(s => s.layouts[s.workspace])
}
