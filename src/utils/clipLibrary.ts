import { hasClipFilter, type ClipFilter } from '@/stores/smartCollectionStore'
import type { Clip } from '@/types/clip'

export const CLIP_CLASSIFICATIONS = ['Positive', 'Improvement', 'Teaching'] as const

function searchableText(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export function filterClips(clips: Clip[], filter: ClipFilter, playerLabels: ReadonlyMap<string, string>): Clip[] {
  if (!hasClipFilter(filter)) return clips
  const terms = searchableText(filter.query.trim()).split(/\s+/).filter(Boolean)
  const matches = filter.match === 'all' ? 'every' : 'some'
  return clips.filter((clip) => {
    const tagKeys = new Set(clip.tags.map((tag) => tag.toLowerCase()))
    if (filter.tags.length > 0 && !filter.tags[matches]((tag) => tagKeys.has(tag.toLowerCase()))) return false
    if (terms.length === 0) return true
    const text = searchableText([
      clip.name, clip.notes, ...clip.tags,
      ...clip.tags.map((tag) => playerLabels.get(tag.toLowerCase()) ?? ''),
    ].join(' '))
    return terms.every((term) => text.includes(term))
  })
}
