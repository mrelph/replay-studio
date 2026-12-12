import type { Annotation } from '@/stores/drawingStore'
import { deserializeFabricObject, type ProjectData } from '@/utils/projectSerializer'
import { loadGraphicAssets } from '@/utils/graphicAssets'
import { fabric } from '@/lib/fabric'
import { applyDash } from '@/utils/lineDash'
import { prepareRebuiltObject } from '@/utils/calloutGeometry'

function validLighting(value: Annotation['spotlightLighting']) {
  return value && [value.dim, value.glow].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ? value : undefined
}

export async function restoreDrawings(project: ProjectData) {
  const restoredAnnotations: Annotation[] = []
  const images = await loadGraphicAssets(project.annotations.map(a => a.fabricData))
  let skippedCount = 0
  for (const serializedAnn of project.annotations) {
    const object = deserializeFabricObject(fabric, serializedAnn.fabricData, images)
    if (!object) {
      skippedCount += 1
      continue
    }
    // The dash pattern is derived from the flag, not saved.
    if (serializedAnn.dashed) applyDash(object, serializedAnn.toolType, true)
    prepareRebuiltObject(object, serializedAnn.toolType)
    restoredAnnotations.push({
      id: serializedAnn.id,
      object,
      startTime: serializedAnn.startTime,
      endTime: serializedAnn.endTime,
      layer: serializedAnn.layer,
      toolType: serializedAnn.toolType,
      fadeIn: serializedAnn.fadeIn,
      fadeOut: serializedAnn.fadeOut,
      drawIn: serializedAnn.drawIn,
      revealDelay: serializedAnn.revealDelay,
      sequenceOrder: Number.isSafeInteger(serializedAnn.sequenceOrder) && serializedAnn.sequenceOrder! >= 0 ? serializedAnn.sequenceOrder : undefined,
      sequencePause: Number.isFinite(serializedAnn.sequencePause) && serializedAnn.sequencePause! >= 0 && serializedAnn.sequencePause! <= 10 ? serializedAnn.sequencePause : undefined,
      baseOpacity: typeof serializedAnn.baseOpacity === 'number' && serializedAnn.baseOpacity >= 0.1 && serializedAnn.baseOpacity <= 1
        ? serializedAnn.baseOpacity : undefined,
      pulse: serializedAnn.pulse === true,
      spotlightLighting: validLighting(serializedAnn.spotlightLighting),
      dashed: serializedAnn.dashed,
      freezeDuration: serializedAnn.freezeDuration,
      freezeAuto: serializedAnn.freezeAuto,
      name: serializedAnn.name,
    })
  }
  return { restoredAnnotations, skippedCount }
}
