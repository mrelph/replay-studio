import { fabric } from '@/lib/fabric'
import { shadowForStyle, type AnnotationStyle } from '@/utils/annotationStyle'
import { recolorKeepingAlpha, surfaceParts } from '@/utils/surfaceShape'

export function comparisonAccent(primary: string, accent: string): string {
  const primaryHex = new fabric.Color(primary).toHex()
  if (primaryHex !== new fabric.Color(accent).toHex()) return accent
  return primaryHex === 'FFB21A' ? '#2569DA' : '#FFB21A'
}

/** Recolor the existing geometry in place, retaining its fill opacity and line patterns. */
export function restyleTactic(group: fabric.Group, toolType: string, primary: string, accent: string, style: AnnotationStyle): void {
  const stroke = (object: fabric.Object, color: string) => {
    object.set({ stroke: color, shadow: shadowForStyle(style, color, 12) })
    object.dirty = true
  }

  if (toolType === 'route-comparison') {
    const colors = [primary, comparisonAccent(primary, accent)]
    group.getObjects().forEach((route, index) => {
      if (!(route instanceof fabric.Group)) return
      const [shaft, head] = route.getObjects()
      const color = colors[index]
      if (!shaft || !head || !color) return
      stroke(shaft, color)
      head.set({ fill: color, shadow: shadowForStyle(style, color, 12) })
      head.dirty = true
      route.dirty = true
    })
  } else if (toolType === 'passing-corridor' || toolType === 'defensive-triangle') {
    const parts = surfaceParts(group)
    if (!parts) return
    const { fill, outline } = parts
    if (typeof fill.fill === 'string') fill.set('fill', recolorKeepingAlpha(fill.fill, primary))
    fill.dirty = true
    stroke(outline, primary)
    const detail = group.getObjects()[2]
    if (detail) {
      detail.set('stroke', accent)
      detail.dirty = true
    }
  }
  group.dirty = true
}
