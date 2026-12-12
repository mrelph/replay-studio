import type { Annotation } from '@/stores/drawingStore'
import { badgeParts } from '@/utils/badgeGeometry'

export function annotationLabel(annotation: Annotation): string {
  if (annotation.name) return annotation.name
  if (annotation.toolType === 'pass') return 'Pass lane'
  if (annotation.toolType === 'badge') {
    const number = badgeParts(annotation.object)?.number.text
    return number ? `Player badge ${number}` : 'Player badge'
  }
  return (annotation.toolType || annotation.id.split('-')[0]).replace(/-/g, ' ')
}
