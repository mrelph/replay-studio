import { useRef } from 'react'
import { useLayout, useWorkspaceStore } from '@/stores/workspaceStore'

export default function InspectorDivider() {
  const origin = useRef<number | null>(null)
  const { width } = useLayout()
  const adjust = useWorkspaceStore(s => s.adjust)
  return <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Resize inspector"
    aria-valuenow={width} aria-valuemin={300} aria-valuemax={560}
    title="Drag or use arrow keys to resize"
    className="group relative w-1 shrink-0 cursor-ew-resize touch-none z-10 bg-surface-sunken hover:bg-accent focus-visible:bg-accent"
    onPointerDown={event => {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      origin.current = event.clientX + (event.currentTarget.nextElementSibling?.getBoundingClientRect().width ?? width)
    }}
    onLostPointerCapture={() => { origin.current = null }}
    onPointerMove={event => {
      if (origin.current !== null) adjust({ width: origin.current - event.clientX })
    }}
    onKeyDown={event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      adjust({ width: event.key === 'Home' ? 300 : event.key === 'End' ? 560 : width + (event.key === 'ArrowLeft' ? 16 : -16) })
    }}>
    <span className="absolute -inset-x-1 inset-y-0" />
    <span className="absolute top-1/2 inset-x-0 h-10 -translate-y-1/2 rounded-full bg-text-disabled group-hover:bg-accent" />
  </div>
}
