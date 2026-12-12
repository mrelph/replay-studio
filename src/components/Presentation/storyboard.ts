import { pickKey } from '@/components/Season/library'
import { isLogo } from '@/stores/graphicsStore'
import type { ProductionPlan } from '@/types/production'
import type { SeasonGame, SeasonPick } from '@/types/season'
import { parseTacticsPlay, tacticsFormation, type TacticsScene } from '@/utils/tactics'
import type { CardKind, SlideBrand } from './cards'

type VideoItem =
  | { kind: 'play'; source: string }
  | { kind: 'comparison'; left: string; right: string }

export type CardItem = {
  kind: CardKind
  subtitle: string
  seconds: number
  scene?: TacticsScene
}

export type Item = (VideoItem | CardItem) & {
  id: string
  title: string
  pauseAfter: boolean
}

export interface Storyboard {
  id: string
  name: string
  items: Item[]
  brand: SlideBrand
  transitions: ProductionPlan['transitions']
  drawings: boolean
  narration: boolean
}

export const BRAND: SlideBrand = { team: '', primary: '#123d53', accent: '#6de6d1', logo: '' }
export const SAVED_KEY = 'replay-presentations-v1'
export const DRAFT_KEY = 'replay-presentation-draft-v1'
export const CARD_SECONDS_MAX = 30

export const ITEM_LABELS: Record<Item['kind'], string> = {
  opening: 'Opening', chapter: 'Chapter', play: 'Clip',
  diagram: 'Diagram', discussion: 'Discussion', comparison: 'Comparison',
}

export function newItem(kind: Item['kind'], title = '', source = '', right = ''): Item {
  const common = { id: crypto.randomUUID(), title, pauseAfter: kind === 'discussion' }
  switch (kind) {
    case 'play': return { ...common, kind, source }
    case 'comparison': return { ...common, kind, left: source, right }
    case 'diagram': return { ...common, kind, subtitle: '', seconds: 6, scene: tacticsFormation('Hockey · 2–1–2') }
    default: return { ...common, kind, subtitle: '', seconds: kind === 'discussion' ? 8 : 4 }
  }
}

export function newStoryboard(brand: SlideBrand = BRAND): Storyboard {
  return {
    id: crypto.randomUUID(), name: '', items: [newItem('opening', 'Team film session')], brand,
    transitions: 'cut', drawings: true, narration: true,
  }
}

export function moveItem(items: Item[], id: string, index: number): Item[] {
  const from = items.findIndex(item => item.id === id)
  if (from < 0 || index === from || index < 0 || index >= items.length) return items
  const next = items.slice()
  next.splice(index, 0, next.splice(from, 1)[0])
  return next
}

export function sourceIndex(games: SeasonGame[]): Map<string, SeasonPick> {
  return new Map(games.flatMap(game => game.clips.map(clip => {
    const source = { game, clip }
    return [pickKey(source), source]
  })))
}

export function isPlayable(pick?: SeasonPick): pick is SeasonPick {
  return Boolean(pick?.game.videoPath && pick.game.videoUrl && Number.isFinite(pick.clip.start)
    && Number.isFinite(pick.clip.end) && pick.clip.start >= 0 && pick.clip.end > pick.clip.start)
}

export function itemSeconds(item: Item, sources: Map<string, SeasonPick>): number {
  if (item.kind === 'play' || item.kind === 'comparison') {
    const keys = item.kind === 'play' ? [item.source] : [item.left, item.right]
    const durations = keys.map(key => {
      const pick = sources.get(key)
      return isPlayable(pick) ? pick.clip.end - pick.clip.start : 0
    })
    return Math.min(...durations)
  }
  return item.seconds
}

export function itemTitle(item: Item, sources: Map<string, SeasonPick>): string {
  const clip = item.kind === 'play' ? sources.get(item.source)?.clip.name : undefined
  return item.title.trim() || clip || ITEM_LABELS[item.kind]
}

export function makeProductionPlan(story: Storyboard, sources: Map<string, SeasonPick>): ProductionPlan {
  if (!story.items.length) throw new Error('Add a slide before presenting.')
  return {
    title: story.name.trim() || 'Team film session',
    transitions: story.transitions,
    drawings: story.drawings,
    narration: story.narration,
    cardBrand: story.brand,
    slides: story.items.map(item => {
      const common = { title: itemTitle(item, sources), pauseAfter: item.pauseAfter }
      if (item.kind === 'play') {
        const pick = sources.get(item.source)
        if (!isPlayable(pick)) throw new Error(`Locate the video for “${common.title}” in Games or choose another clip.`)
        return { ...common, kind: 'play', pick }
      }
      if (item.kind === 'comparison') {
        const left = sources.get(item.left)
        const right = sources.get(item.right)
        if (!isPlayable(left) || !isPlayable(right) || item.left === item.right) {
          throw new Error(`Choose two different available clips for “${common.title}”.`)
        }
        return { ...common, kind: 'comparison', left, right }
      }
      return {
        ...common,
        kind: 'card',
        seconds: item.seconds,
        design: { kind: item.kind, subtitle: item.subtitle, scene: item.scene },
      }
    }),
  }
}

function object(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : ''
const source = (value: unknown) => typeof value === 'string' ? value : ''
const color = (value: unknown, fallback: string) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback

function readItem(value: unknown): Item | undefined {
  const data = object(value)
  if (!data || typeof data.kind !== 'string' || !Object.prototype.hasOwnProperty.call(ITEM_LABELS, data.kind)) return
  const kind = data.kind as Item['kind']
  const id = text(data.id, 100)
  if (!id) return
  const common = { id, title: text(data.title, 120), pauseAfter: data.pauseAfter === true }
  if (kind === 'play') return { ...common, kind, source: source(data.source) }
  if (kind === 'comparison') return { ...common, kind, left: source(data.left), right: source(data.right) }
  const scene = kind === 'diagram'
    ? parseTacticsPlay({ name: '', duration: 3, ghosts: false, actual: data.scene, recommended: data.scene })?.actual
    : undefined
  const seconds = typeof data.seconds === 'number' && Number.isFinite(data.seconds)
    ? Math.max(1, Math.min(CARD_SECONDS_MAX, data.seconds)) : 4
  if (kind === 'diagram' && !scene) return
  return { ...common, kind, subtitle: text(data.subtitle, 280), seconds, scene }
}

export function readStoryboard(value: unknown): Storyboard | undefined {
  const data = object(value)
  const brand = object(data?.brand)
  const id = text(data?.id, 100)
  if (!id || !Array.isArray(data?.items)) return
  const items = new Map<string, Item>()
  for (const raw of data.items) {
    const item = readItem(raw)
    if (item && !items.has(item.id)) items.set(item.id, item)
  }
  return {
    id, name: text(data.name, 120), items: [...items.values()],
    brand: brand ? {
      team: text(brand.team, 48),
      primary: color(brand.primary, BRAND.primary),
      accent: color(brand.accent, BRAND.accent),
      logo: isLogo(brand.logo) ? brand.logo : '',
    } : BRAND,
    transitions: data.transitions === 'dip' ? 'dip' : 'cut',
    drawings: data.drawings !== false,
    narration: data.narration !== false,
  }
}

export function readSaved(): Storyboard[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]')
    if (Array.isArray(raw)) return raw.map(readStoryboard).filter((draft): draft is Storyboard => Boolean(draft?.name.trim()))
  } catch { /* The library may be unavailable in a restricted renderer. */ }
  return []
}

export function writeSaved(items: Storyboard[]) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(items))
}

export function readDraft(brand?: SlideBrand): Storyboard {
  try {
    const saved = readStoryboard(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null'))
    if (saved) return saved
  } catch { /* An unreadable draft may be replaced. */ }
  return newStoryboard(brand)
}

export function writeDraft(draft: Storyboard) {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
}
