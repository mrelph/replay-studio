import { describe, it, expect } from 'vitest'
import { fabric } from '@/lib/fabric'
import { applyReveal, stripReveal, strokeLength, revealKind, unrevealedGeometry } from './reveal'
import { buildRing } from '@/components/Canvas/tools/ringTool'
import { buildZone } from '@/components/Canvas/tools/zoneTool'
import { buildBadge } from '@/components/Canvas/tools/badgeTool'
import { buildDirection } from '@/components/Canvas/tools/directionTool'
import { GRAPHICS_PRESETS } from '@/utils/graphicsPresets'
import { badgeParts } from '@/utils/badgeGeometry'
import { deserializeFabricObject, serializeFabricObject } from '@/utils/projectSerializer'
import { buildCallout } from '@/components/Canvas/tools/calloutTool'
import { calloutParts } from '@/utils/calloutGeometry'
import { surfaceParts } from '@/utils/surfaceShape'
import { applyDash, dashPattern, revealDashArray } from '@/utils/lineDash'

// jsdom has no 2D canvas; IText measures text on construction, so stub a permissive context.
const mockContext = new Proxy({} as Record<string, unknown>, {
  get(target, prop: string) {
    if (prop in target) return target[prop]
    if (prop === 'measureText') return (text: string) => ({ width: (text?.length || 0) * 8 })
    if (prop === 'canvas') return { width: 0, height: 0 }
    if (prop === 'getContextAttributes') return () => ({})
    return () => undefined
  },
  set(target, prop: string, value) {
    target[prop] = value
    return true
  },
})
HTMLCanvasElement.prototype.getContext = (() => mockContext) as unknown as HTMLCanvasElement['getContext']

describe('reveal', () => {
  it('maps tool types to reveal kinds', () => {
    expect(revealKind('pen')).toBe('stroke')
    expect(revealKind('arc-arrow')).toBe('arrow')
    expect(revealKind('text')).toBe('none')
    expect(revealKind('ring')).toBe('ring')
    expect(revealKind('zone')).toBe('zone')
    expect(revealKind('pass')).toBe('arrow')
    expect(revealKind('badge')).toBe('badge')
    expect(revealKind('callout')).toBe('callout')
    expect(revealKind('passing-corridor')).toBe('zone')
    expect(revealKind('defensive-triangle')).toBe('zone')
    expect(revealKind('route-comparison')).toBe('route-comparison')
  })

  it('half-reveals a line', () => {
    const line = new fabric.Line([0, 0, 100, 0], { stroke: '#f00', strokeWidth: 4 })
    applyReveal(line, 'line', 0.5)
    expect(line.strokeDashArray).toEqual([100, 100])
    expect(line.strokeDashOffset).toBeCloseTo(50)
  })

  it('restores the original state at 1', () => {
    const line = new fabric.Line([0, 0, 100, 0], { stroke: '#f00' })
    const before = JSON.stringify(line.toObject())
    applyReveal(line, 'line', 0.3)
    applyReveal(line, 'line', 1)
    expect(JSON.stringify(line.toObject())).toBe(before)
  })

  it('stripReveal undoes a mid-reveal state', () => {
    const rect = new fabric.Rect({ width: 50, height: 30, stroke: '#f00', fill: 'transparent' })
    const before = JSON.stringify(rect.toObject())
    applyReveal(rect, 'rectangle', 0.4)
    stripReveal(rect)
    expect(JSON.stringify(rect.toObject())).toBe(before)
  })

  it('stripReveal undoes a mid-reveal arrow', () => {
    const shaft = new fabric.Line([0, 0, 100, 0], { stroke: '#f00' })
    const head = new fabric.Triangle({ width: 24, height: 25 })
    const arrow = new fabric.Group([shaft, head])
    const before = JSON.stringify(arrow.toObject())
    applyReveal(arrow, 'arrow', 0.9)
    stripReveal(arrow)
    expect(JSON.stringify(arrow.toObject())).toBe(before)
  })

  it('draws both comparison routes on, preserving the recommended route’s dashes', () => {
    const actual = new fabric.Path('M 0 0 L 100 0', { stroke: '#f00', strokeWidth: 4 })
    const recommended = new fabric.Path('M 0 0 L 100 20', { stroke: '#0a0', strokeWidth: 4, strokeDashArray: [12, 8] })
    const route = new fabric.Group([
      new fabric.Group([actual, new fabric.Triangle({ width: 12, height: 15 })]),
      new fabric.Group([recommended, new fabric.Triangle({ width: 12, height: 15 })]),
    ])
    const before = JSON.stringify(route.toObject())
    applyReveal(route, 'route-comparison', 0.5)
    expect(actual.strokeDashArray).toEqual([100, 100])
    expect(recommended.strokeDashArray).toEqual(revealDashArray([12, 8], strokeLength(recommended), 0.5 / 0.85))
    expect(unrevealedGeometry(recommended).strokeDashArray).toEqual([12, 8])
    stripReveal(route)
    expect(JSON.stringify(route.toObject())).toBe(before)
  })

  it('uses local length on a scaled shape', () => {
    const line = new fabric.Line([0, 0, 100, 0], { stroke: '#f00', scaleX: 3 })
    applyReveal(line, 'line', 0.5)
    expect(line.strokeDashArray).toEqual([100, 100])
  })

  it('holds the arrowhead back until 0.85', () => {
    const shaft = new fabric.Line([0, 0, 100, 0], { stroke: '#f00' })
    const head = new fabric.Triangle({ width: 24, height: 25 })
    const arrow = new fabric.Group([shaft, head])
    applyReveal(arrow, 'arrow', 0.5)
    expect(head.visible).toBe(false)
    applyReveal(arrow, 'arrow', 0.925)
    expect(head.visible).toBe(true)
    expect(head.scaleX).toBeCloseTo(0.5)
    applyReveal(arrow, 'arrow', 1)
    expect(head.scaleX).toBe(1)
    expect(shaft.strokeDashArray ?? null).toBeNull()
  })

  it('ignores text and spotlight', () => {
    const text = new fabric.IText('hi')
    const before = JSON.stringify(text.toObject())
    applyReveal(text, 'text', 0.2)
    expect(JSON.stringify(text.toObject())).toBe(before)
  })

  it('measures a path by its segments', () => {
    const path = new fabric.Path('M 0 0 L 30 0 L 30 40')
    expect(strokeLength(path)).toBeCloseTo(70)
  })

  it('strokeLength of rect and ellipse', () => {
    expect(strokeLength(new fabric.Rect({ width: 50, height: 30 }))).toBe(160)
    expect(strokeLength(new fabric.Ellipse({ rx: 10, ry: 10 }))).toBeCloseTo(2 * Math.PI * 10, 1)
  })

  it('strokeLength of a legacy circle', () => {
    expect(strokeLength(new fabric.Circle({ radius: 10 }))).toBeCloseTo(2 * Math.PI * 10, 5)
  })
  describe('ring', () => {
    const ring = () => buildRing({ center: { x: 100, y: 100 }, rx: 50, ry: 20, color: '#ffcc00', strokeWidth: 4, style: 'outline' })

    it('draws the outline first, then fades the fill in', () => {
      const group = ring()
      const { fill, outline } = surfaceParts(group)!
      applyReveal(group, 'ring', 0.5)
      expect(outline.strokeDashArray).toHaveLength(2)
      expect(fill.opacity).toBe(0)
      applyReveal(group, 'ring', 0.925)
      expect(fill.opacity).toBeCloseTo(0.5)
      applyReveal(group, 'ring', 1)
      expect(fill.opacity).toBe(1)
      expect(outline.strokeDashArray).toBeFalsy()
    })

    it('stripReveal restores a mid-reveal ring', () => {
      const group = ring()
      const before = JSON.stringify(group.toObject())
      applyReveal(group, 'ring', 0.9)
      stripReveal(group)
      expect(JSON.stringify(group.toObject())).toBe(before)
    })

    it('never scales or hides the outline as if it were an arrowhead', () => {
      const group = ring()
      const { outline } = surfaceParts(group)!
      for (const fraction of [0, 0.3, 0.5, 0.9, 1]) {
        applyReveal(group, 'ring', fraction)
        expect(outline.visible).toBe(true)
        expect(outline.scaleX).toBe(1)
        expect(outline.scaleY).toBe(1)
      }
      applyReveal(group, 'ring', 0.5)
      stripReveal(group)
      expect(outline.visible).toBe(true)
      expect(outline.scaleX).toBe(1)
    })

    it('an arrow still takes the arrow path', () => {
      const shaft = new fabric.Line([0, 0, 100, 0], { stroke: '#f00', strokeWidth: 4 })
      const head = new fabric.Triangle({ width: 20, height: 25 })
      const arrow = new fabric.Group([shaft, head])
      applyReveal(arrow, 'arrow', 0.5)
      expect(head.visible).toBe(false)
      expect(shaft.strokeDashArray).toHaveLength(2)
    })

  })
  describe('broadcast graphics', () => {
    const graphics = GRAPHICS_PRESETS.ice
    const style = { color: graphics.colors[0], strokeWidth: graphics.width, style: graphics.style, graphics }
    const points = [{ x: 10, y: 20 }, { x: 190, y: 40 }, { x: 210, y: 170 }, { x: 80, y: 120 }]

    it('reveals the polished zone outline before its fill and corner marks', () => {
      const group = buildZone({ points, ...style })
      const [fill, outline, corners] = group.getObjects()
      expect(corners.stroke).toBeTruthy()
      applyReveal(group, 'zone', 0.5)
      expect(outline.strokeDashArray).toHaveLength(2)
      expect(fill.opacity).toBe(0)
      expect(corners.opacity).toBe(0)
      applyReveal(group, 'zone', 0.925)
      expect(corners.opacity).toBeCloseTo(0.5)
      stripReveal(group)
      expect(outline.strokeDashArray).toBeFalsy()
      expect(fill.opacity).toBe(1)
      expect(corners.opacity).toBe(1)
    })

    it('round-trips the layered floor ring through project data', () => {
      const ring = buildRing({ center: points[1], rx: 80, ry: 26, ...style })
      expect(ring.getObjects()).toHaveLength(3)
      const rim = ring.getObjects()[2]
      const data = serializeFabricObject(ring)
      const rebuilt = deserializeFabricObject(fabric, data) as fabric.Group
      expect(serializeFabricObject(rebuilt)).toEqual(data)
      expect(rebuilt.getCenterPoint()).toMatchObject(points[1])
      applyReveal(ring, 'ring', 0.7)
      expect(rim.opacity).toBe(0)
      stripReveal(ring)
      expect(serializeFabricObject(ring)).toEqual(data)
    })

    it('keeps a new badge readable after saving and resets reveal opacity', () => {
      const badge = buildBadge({ at: points[2], number: '08', scale: 1, ...style })
      const data = serializeFabricObject(badge)
      const rebuilt = deserializeFabricObject(fabric, data) as fabric.Group
      const { plate, number } = badgeParts(rebuilt)!
      expect(number.text).toBe('08')
      expect(number.fill).toBe('#F5F8FC')
      expect(plate.fill).toBe('#0B1E2C')
      expect(rebuilt.getCenterPoint()).toMatchObject(points[2])
      applyReveal(rebuilt, 'badge', 0.5)
      expect(plate.opacity).toBeCloseTo(2 / 3)
      expect(number.opacity).toBeCloseTo(0.375)
      applyReveal(rebuilt, 'badge', 1)
      expect(serializeFabricObject(rebuilt)).toEqual(data)
    })

    it('keeps the arrow tip on the requested point and preserves pass-lane reveal', () => {
      const [start, end, , control] = points
      const arc = buildDirection({ start, end, control, tool: 'arc-arrow', ...style })
      const [shaft, head] = arc.getObjects() as [fabric.Path, fabric.Path]
      expect(shaft.path?.[1]).toEqual(['Q', expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number)])
      expect(head.path?.[0]).toEqual(['M', end.x, end.y])
      const pass = buildDirection({ start, end, tool: 'pass', ...style })
      const [dash, chevron] = pass.getObjects() as [fabric.Line, fabric.Path]
      const before = [...(dash.strokeDashArray ?? [])]
      expect(before).toHaveLength(2)
      expect(chevron.path?.[1]).toEqual(['L', end.x, end.y])
      applyReveal(pass, 'pass', 0.4, { dashed: true })
      expect(chevron.visible).toBe(false)
      expect(dash.strokeDashArray!.length).toBeGreaterThan(2)
      stripReveal(pass)
      expect(chevron.visible).toBe(true)
      expect(dash.strokeDashArray).toEqual(before)
    })
  })
  describe('callout', () => {
    const callout = () => {
      const label = new fabric.IText('Pass', { left: 200, top: 50, fill: '#ffcc00', opacity: 0.8 })
      return buildCallout({ target: { x: 50, y: 200 }, label, color: '#ffcc00', strokeWidth: 4, style: 'outline' })
    }

    it('shows the dot at once, draws the leader to 0.85, then fades the label in', () => {
      const group = callout()
      const { dot, leader, label } = calloutParts(group)!
      applyReveal(group, 'callout', 0.4)
      expect(dot.visible).toBe(true)
      expect(dot.opacity).toBe(1)
      expect(leader.strokeDashArray).toHaveLength(2)
      expect(leader.strokeDashOffset).toBeGreaterThan(0)
      expect(label.opacity).toBe(0)
      applyReveal(group, 'callout', 0.925)
      expect(leader.strokeDashArray).toBeFalsy()
      expect(label.opacity).toBeCloseTo(0.4)
      applyReveal(group, 'callout', 1)
      expect(label.opacity).toBe(0.8)
      expect(leader.strokeDashArray).toBeFalsy()
    })

    it('stripReveal restores a mid-reveal callout', () => {
      const group = callout()
      const before = JSON.stringify(group.toObject())
      applyReveal(group, 'callout', 0.4)
      stripReveal(group)
      expect(JSON.stringify(group.toObject())).toBe(before)
      applyReveal(group, 'callout', 0.9)
      stripReveal(group)
      expect(JSON.stringify(group.toObject())).toBe(before)
    })

    it('is never treated as an arrow', () => {
      const group = callout()
      const { dot, leader } = calloutParts(group)!
      applyReveal(group, 'callout', 0.5)
      expect(dot.strokeDashArray).toBeFalsy()
      expect(leader.visible).toBe(true)
      expect(leader.scaleX).toBe(1)
    })
  })
  describe('dashed', () => {
    const dashedLine = () => {
      const line = new fabric.Line([0, 0, 100, 0], { stroke: '#f00', strokeWidth: 4, strokeLineCap: 'round' })
      applyDash(line, 'line', true)
      return line
    }

    it('reveals the dash pattern along the drawn length', () => {
      const line = dashedLine()
      applyReveal(line, 'line', 0.5, { dashed: true })
      expect(line.strokeDashArray).toEqual(revealDashArray(dashPattern(4), 100, 0.5))
      expect(line.strokeDashOffset).toBe(0)
      applyReveal(line, 'line', 1, { dashed: true })
      expect(line.strokeDashArray).toEqual([12, 8])
    })

    it('stripReveal puts the plain pattern back', () => {
      const line = dashedLine()
      applyReveal(line, 'line', 0.4, { dashed: true })
      stripReveal(line)
      expect(line.strokeDashArray).toEqual([12, 8])
    })

    it('a solid line still reveals with [L, L]', () => {
      const line = new fabric.Line([0, 0, 100, 0], { stroke: '#f00', strokeWidth: 4 })
      applyReveal(line, 'line', 0.5, { dashed: false })
      expect(line.strokeDashArray).toEqual([100, 100])
      expect(line.strokeDashOffset).toBeCloseTo(50)
    })

    it('measures a uniform-stroke dashed line in screen units when scaled', () => {
      const line = dashedLine()
      line.set({ scaleX: 2, scaleY: 2 })
      applyReveal(line, 'line', 0.5, { dashed: true })
      expect(line.strokeDashArray).toEqual(revealDashArray(dashPattern(4), 200, 0.5))
    })

    it('reveals a dashed pen path with many segments', () => {
      const path = new fabric.Path('M 0 0 L 10 0 L 10 10 L 20 10 L 20 20 L 30 20 L 30 30 L 40 30', { stroke: '#f00', strokeWidth: 2 })
      applyDash(path, 'path', true)
      applyReveal(path, 'path', 0.5, { dashed: true })
      expect(path.strokeDashArray).toEqual(revealDashArray([6, 4], strokeLength(path), 0.5))
      applyReveal(path, 'path', 1, { dashed: true })
      expect(path.strokeDashArray).toEqual([6, 4])
    })

    it('holds a dashed arrow\'s head back until 0.85 and never dashes it', () => {
      const shaft = new fabric.Line([0, 0, 100, 0], { stroke: '#f00', strokeWidth: 4, strokeLineCap: 'round' })
      const head = new fabric.Triangle({ width: 24, height: 25 })
      const arrow = new fabric.Group([shaft, head])
      applyDash(arrow, 'arrow', true)
      for (const fraction of [0, 0.5, 0.84]) {
        applyReveal(arrow, 'arrow', fraction, { dashed: true })
        expect(head.visible).toBe(false)
        expect(head.strokeDashArray).toBeFalsy()
      }
      expect(shaft.strokeDashArray).toEqual(revealDashArray([12, 8], 100, 0.84 / 0.85))
      applyReveal(arrow, 'arrow', 0.925, { dashed: true })
      expect(head.visible).toBe(true)
      expect(head.strokeDashArray).toBeFalsy()
      applyReveal(arrow, 'arrow', 1, { dashed: true })
      expect(shaft.strokeDashArray).toEqual([12, 8])
      expect(head.strokeDashArray).toBeFalsy()
    })
  })
})
