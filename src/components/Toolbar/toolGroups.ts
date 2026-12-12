import type { ToolType } from '@/stores/toolStore'
import {
  MousePointer2, Pen, Minus, ArrowUpRight, Redo, Square, Circle, Type,
  Sun, ZoomIn, Eraser, CircleDot, Pentagon, MessageSquareText, Route, Hash,
  ArrowRightFromLine, Triangle, GitFork, type LucideIcon,
} from 'lucide-react'

export const TOOL_GROUPS: { label: string; tools: { tool: ToolType; icon: LucideIcon; label: string }[] }[] = [
  { label: 'Selection', tools: [
    { tool: 'select', icon: MousePointer2, label: 'Select' },
  ] },
  { label: 'Draw', tools: [
    { tool: 'pen', icon: Pen, label: 'Freehand' },
    { tool: 'line', icon: Minus, label: 'Line' },
    { tool: 'arrow', icon: ArrowUpRight, label: 'Arrow' },
    { tool: 'arc-arrow', icon: Redo, label: 'Arc Arrow' },
    { tool: 'pass', icon: Route, label: 'Passing Lane' },
    { tool: 'erase', icon: Eraser, label: 'Eraser' },
  ] },
  { label: 'Shapes and text', tools: [
    { tool: 'rectangle', icon: Square, label: 'Rectangle' },
    { tool: 'circle', icon: Circle, label: 'Ellipse' },
    { tool: 'text', icon: Type, label: 'Text' },
  ] },
  { label: 'Field', tools: [
    { tool: 'ring', icon: CircleDot, label: 'Player Ring' },
    { tool: 'badge', icon: Hash, label: 'Player Number' },
    { tool: 'zone', icon: Pentagon, label: 'Zone' },
    { tool: 'callout', icon: MessageSquareText, label: 'Callout' },
  ] },
  { label: 'Tactics', tools: [
    { tool: 'passing-corridor', icon: ArrowRightFromLine, label: 'Passing Corridor' },
    { tool: 'defensive-triangle', icon: Triangle, label: 'Defensive Triangle' },
    { tool: 'route-comparison', icon: GitFork, label: 'Route Comparison' },
  ] },
  { label: 'Effects', tools: [
    { tool: 'spotlight', icon: Sun, label: 'Spotlight' },
    { tool: 'magnifier', icon: ZoomIn, label: 'Zoom Lens' },
  ] },
]
