import { fabric } from '@/lib/fabric'

export function badgeParts(object: fabric.Object | undefined): { plate: fabric.Circle; number: fabric.IText } | null {
  if (!(object instanceof fabric.Group)) return null
  const [plate, number] = object.getObjects()
  if (object.size() !== 2 || !(plate instanceof fabric.Circle) || !(number instanceof fabric.IText)) return null
  return { plate, number }
}
