import { describe, expect, it } from 'vitest'
import { fabric } from '@/lib/fabric'
import { buildRouteComparison, buildTacticalSurface } from '@/components/Canvas/tools/tacticalGeometry'
import { applyReveal } from '@/export/reveal'
import { readKit, type GraphicsKit } from '@/stores/graphicsStore'
import { deserializeFabricObject, serializeFabricObject } from './projectSerializer'
import { restyleDrawing } from './projectGraphics'

const kit: GraphicsKit = { team: 'Ravens', primary: '#112233', accent: '#aaee44', logo: '', style: 'minimal' }
const paint = { color: '#ffaa00', strokeWidth: 6, style: 'outline' as const }
const path = [{ x: 10, y: 30 }, { x: 100, y: 120 }]

describe('project graphics', () => {
  it('rejects invalid styles and colors, drops external images and limits team names', () => {
    expect(readKit({ ...kit, style: ['minimal'] })).toBeUndefined()
    expect(readKit({ ...kit, primary: 'red' })).toBeUndefined()
    expect(readKit({ ...kit, logo: 'https://example.org/logo.png', team: 'a'.repeat(90) }))
      .toEqual({ ...kit, team: 'a'.repeat(48) })
  })

  it('keeps a tactical surface in place while switching styles and colors', () => {
    const object = buildTacticalSurface('passing-corridor', path[0], path[1], paint)
    const annotation = { object, toolType: 'passing-corridor' }
    const bounds = object.getBoundingRect()
    restyleDrawing(annotation, kit, true)
    expect(object.item(1).stroke).toBe(paint.color)
    expect(object.item(1).shadow).toBeFalsy()
    restyleDrawing(annotation, kit, false)
    expect(object.item(1).stroke).toBe(kit.primary)
    expect(object.item(2).stroke).toBe(kit.accent)
    expect(object.item(0).fill).toBe('rgba(17,34,51,0.07)')
    expect(object.getBoundingRect()).toEqual(bounds)
  })

  it('saves both complete routes during a reveal with the original recommendation pattern', () => {
    const object = buildRouteComparison(path, [{ x: 20, y: 40 }, { x: 230, y: 80 }], paint)
    object.set({ angle: 20, flipX: true, skewY: 7 })
    restyleDrawing({ object, toolType: 'route-comparison' }, kit, false)
    const before = serializeFabricObject(object)
    applyReveal(object, 'route-comparison', 0.7)
    const saved = serializeFabricObject(object)
    expect(saved).toEqual(before)
    const group = deserializeFabricObject(fabric, saved) as fabric.Group
    expect(group.flipX).toBe(true)
    expect(group.skewY).toBe(7)
    const [actual, recommended] = group.getObjects() as fabric.Group[]
    expect(actual.item(0).stroke).toBe(kit.primary)
    expect(recommended.item(0).stroke).toBe(kit.accent)
    expect(recommended.item(0).strokeDashArray).toEqual(before.objects?.[1].objects?.[0].strokeDashArray)
  })
})
