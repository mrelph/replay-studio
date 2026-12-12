import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TEXT_FORMAT } from '@/utils/textFormat'
import { buildTacticalSurface, type TacticalTool } from './tacticalGeometry'
import { restyleTactic } from './tacticalStyle'
import { createTacticalTool } from './tacticalTool'
import { abandonGesture } from './abandon'
import type { ToolContext, ToolPoint } from './types'

const paint = { color: '#34C759', strokeWidth: 4, style: 'outline' as const }
const event = {} as fabric.IEvent

function setup(kind: TacticalTool, zoom = 1) {
  const objects = new Set<fabric.Object>()
  const canvas = {
    getContext: () => ({}),
    getZoom: () => zoom,
    add: (object: fabric.Object) => objects.add(object),
    remove: (object: fabric.Object) => objects.delete(object),
    requestRenderAll: vi.fn(),
  } as unknown as fabric.Canvas
  const commit = vi.fn<(object: fabric.Object, toolType: string) => void>()
  const setHint = vi.fn<(hint: string | null) => void>()
  const ctx: ToolContext = { canvas, ...paint, textFormat: DEFAULT_TEXT_FORMAT, commit, setHint }
  const tool = createTacticalTool(kind)
  const drag = (start: ToolPoint, end: ToolPoint, ...waypoints: ToolPoint[]) => {
    tool.onDown?.(ctx, start, event)
    waypoints.forEach((point) => tool.onMove?.(ctx, point, event))
    tool.onUp?.(ctx, end, event)
  }
  return { commit, setHint, ctx, tool, drag, objects }
}

describe('tactical surfaces', () => {
  it.each([
    ['passing-corridor', 4],
    ['defensive-triangle', 3],
  ] as const)('draws a %s with %d oriented corners and aligned layers', (kind, corners) => {
    const start = { x: 55, y: 95 }
    const end = { x: 110, y: 20 }
    const group = buildTacticalSurface(kind, start, end, paint)
    const [fill, outline, accent] = group.getObjects() as fabric.Path[]
    expect(outline.path).toHaveLength(corners + 1)
    expect(fill.path).toEqual(outline.path)
    expect(fill.getCenterPoint()).toEqual(outline.getCenterPoint())
    expect(fill.fill).toBe('rgba(52,199,89,0.18)')
    expect(outline.stroke).toBe(paint.color)
    expect(accent.stroke).toBe('#9CBCE0')
    if (kind === 'defensive-triangle') expect(outline.path?.[1]).toEqual(['L', end.x, end.y])

    restyleTactic(group, kind, '#0000FF', '#FFB21A', 'glow')
    expect(fill.fill).toBe('rgba(0,0,255,0.18)')
    expect(outline.stroke).toBe('#0000FF')
    expect(outline.shadow).toMatchObject({ color: '#0000FF' })
    expect(accent.stroke).toBe('#FFB21A')
  })

  it('previews a non-interactive graphic and checks drag distance in display pixels', () => {
    const { commit, ctx, tool, drag, objects } = setup('passing-corridor', 0.5)
    drag({ x: 20, y: 30 }, { x: 28, y: 30 })
    expect(commit).not.toHaveBeenCalled()
    expect(objects.size).toBe(0)

    tool.onDown?.(ctx, { x: 20, y: 30 }, event)
    tool.onMove?.(ctx, { x: 40, y: 50 }, event)
    expect([...objects][0]).toMatchObject({ selectable: false, evented: false, excludeFromExport: true })
    tool.onUp?.(ctx, { x: 40, y: 50 }, event)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit.mock.calls[0][1]).toBe('passing-corridor')
    expect(objects.size).toBe(0)
  })
})

describe('route comparison', () => {
  it('keeps the actual route on screen until the recommended route commits the pair', () => {
    const { commit, setHint, ctx, tool, drag, objects } = setup('route-comparison')
    drag({ x: 10, y: 50 }, { x: 90, y: 70 }, { x: 40, y: 20 }, { x: 65, y: 65 })
    expect(commit).not.toHaveBeenCalled()
    expect(objects.size).toBe(1)
    expect(tool.isBusy?.()).toBe(true)
    expect(setHint).toHaveBeenLastCalledWith('Drag the recommended route. Esc cancels.')

    drag({ x: 20, y: 60 }, { x: 21, y: 60 })
    expect(tool.isBusy?.()).toBe(true)
    expect(commit).not.toHaveBeenCalled()

    ctx.color = '#9CBCE0'
    drag({ x: 20, y: 60 }, { x: 85, y: 75 }, { x: 40, y: 55 })
    expect(commit).toHaveBeenCalledTimes(1)
    const [shape, kind] = commit.mock.calls[0]
    expect(kind).toBe('route-comparison')
    const [actual, recommended] = (shape as fabric.Group).getObjects() as fabric.Group[]
    const [actualShaft, actualHead] = actual.getObjects() as fabric.Path[]
    const [recommendedShaft, recommendedHead] = recommended.getObjects() as fabric.Path[]
    expect(actualShaft.path?.[0]).toEqual(['M', 10, 50])
    expect(actualShaft.path?.[1]).toEqual(['Q', 40, 20, 52.5, 42.5])
    expect(actualHead.path?.[0]).toEqual(['M', 90, 70])
    expect(recommendedShaft.path?.[0]).toEqual(['M', 20, 60])
    expect(recommendedHead.path?.[0]).toEqual(['M', 85, 75])
    expect(actualShaft.stroke).toBe('#9CBCE0')
    expect(actualShaft.strokeDashArray).toBeUndefined()
    expect(recommendedShaft.stroke).not.toBe(actualShaft.stroke)
    expect(recommendedShaft.strokeDashArray).toEqual([12, 8])
    expect(objects.size).toBe(0)
    expect(setHint).toHaveBeenLastCalledWith(null)
    expect(tool.isBusy?.()).toBe(false)
  })

  it.each(['play', 'seek', 'restore', 'dispose', 'escape'] as const)('clears the first route on %s', (reason) => {
    const { commit, setHint, ctx, tool, drag, objects } = setup('route-comparison')
    drag({ x: 10, y: 50 }, { x: 90, y: 70 })
    if (reason === 'escape') {
      expect(tool.onKey?.(ctx, new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true)
    } else {
      abandonGesture(tool, ctx, reason, false)
    }
    expect(commit).not.toHaveBeenCalled()
    expect(objects.size).toBe(0)
    expect(setHint).toHaveBeenLastCalledWith(null)
    expect(tool.isBusy?.()).toBe(false)
  })
})
