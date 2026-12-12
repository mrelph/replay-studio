import { isLogo } from '@/stores/graphicsStore'
import type { SerializedFabricData } from './projectSerializer'

/** Embed a small raster in the project. No external URLs or SVG scripts on reopen. */
export async function importLogo(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
    throw new Error('Choose a PNG, JPEG or WebP up to 8 MB.')
  }
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const ratio = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image processing is unavailable.')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/png')
    if (!isLogo(url)) throw new Error('Unable to prepare this logo.')
    return url
  } finally { bitmap.close() }
}

export async function loadGraphicAssets(objects: SerializedFabricData[]) {
  const images = new Map<string, HTMLImageElement>()
  function collect(obj: SerializedFabricData) {
    if (obj?.type === 'group' && Array.isArray(obj.objects)) obj.objects.forEach(collect)
    if (obj?.type !== 'image' || !isLogo(obj.src) || images.has(obj.src)) return
    const image = new Image()
    image.src = obj.src
    images.set(obj.src, image)
  }
  objects.forEach(collect)
  await Promise.all(Array.from(images, async ([src, image]) => {
    try { await image.decode() }
    catch { images.delete(src) }
  }))
  return images
}
