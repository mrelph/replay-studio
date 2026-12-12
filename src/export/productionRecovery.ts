import { gameFromFile } from '@/components/Season/library'
import { isLogo } from '@/stores/graphicsStore'
import type { ProductionPick, ProductionPlan, ProductionSlide } from '@/types/production'
import { MAX_SEASON_REEL_CLIPS } from '@/types/seasonExport'
import { parseTacticsPlay } from '@/utils/tactics'

function snapshotPick({game, clip}: ProductionPick): ProductionPick {
  const {id, projectPath, name, videoPath, videoUrl, sourceDuration} = game
  return {
    game: {id, projectPath, name, videoPath, videoUrl, sourceDuration},
    clip: {id: clip.id, name: clip.name, start: clip.start, end: clip.end},
  }
}

function mapPicks(slide: ProductionSlide, map: (pick: ProductionPick) => ProductionPick): ProductionSlide {
  switch (slide.kind) {
    case 'play': return {...slide, pick: map(slide.pick)}
    case 'comparison': return {...slide, left: map(slide.left), right: map(slide.right)}
    case 'card': return slide
  }
}

/** Preserve the selected cuts without repeating each game's roster and clip library. */
export function snapshotProduction(plan: ProductionPlan): ProductionPlan {
  return {...plan, slides: plan.slides.map(slide => mapPicks(slide, snapshotPick))}
}

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function validPick(value: unknown) {
  const pick = record(value)
  const game = record(pick?.game)
  const clip = record(pick?.clip)
  return Boolean(game && clip
    && [game.id, game.projectPath, game.name, game.videoPath, game.videoUrl, clip.id, clip.name]
      .every(field => typeof field === 'string' && field.length > 0)
    && (game.sourceDuration === undefined || typeof game.sourceDuration === 'number' && game.sourceDuration > 0)
    && typeof clip.start === 'number' && Number.isFinite(clip.start) && clip.start >= 0
    && typeof clip.end === 'number' && Number.isFinite(clip.end) && clip.end > clip.start)
}

function validBrand(value: unknown, teamRequired = false) {
  const brand = record(value)
  return brand && [brand.primary, brand.accent].every(color => typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color))
    && (brand.logo === '' || isLogo(brand.logo)) && (!teamRequired || typeof brand.team === 'string')
}

export function validProductionPlan(value: unknown): value is ProductionPlan {
  const plan = record(value)
  if (!plan || typeof plan.title !== 'string' || typeof plan.drawings !== 'boolean' || typeof plan.narration !== 'boolean'
    || (plan.transitions !== 'cut' && plan.transitions !== 'dip')
    || !Array.isArray(plan.slides) || !plan.slides.length || plan.slides.length > MAX_SEASON_REEL_CLIPS) return false
  if (plan.intro !== undefined) {
    const intro = record(plan.intro)
    if (!intro || typeof intro.title !== 'string' || typeof intro.context !== 'string'
      || (intro.brand !== undefined && !validBrand(intro.brand))) return false
  }
  return plan.slides.every(raw => {
    const slide = record(raw)
    if (!slide || typeof slide.title !== 'string'
      || (slide.pauseAfter !== undefined && typeof slide.pauseAfter !== 'boolean')) return false
    if (slide.kind === 'play') return validPick(slide.pick)
    if (slide.kind === 'comparison') return validPick(slide.left) && validPick(slide.right)
    const design = record(slide.design)
    return slide.kind === 'card' && typeof slide.seconds === 'number' && slide.seconds > 0 && slide.seconds <= 30
      && validBrand(plan.cardBrand, true) && Boolean(design && typeof design.subtitle === 'string'
        && (design.kind === 'opening' || design.kind === 'chapter' || design.kind === 'discussion'
          || (design.kind === 'diagram' && parseTacticsPlay({
            name: '', duration: 3, ghosts: false, actual: design.scene, recommended: design.scene,
          }))))
  })
}

/** Refresh the session's permissions through the library and recheck every selected clip. */
export async function reconnectProduction(plan: ProductionPlan, signal: AbortSignal): Promise<ProductionPlan> {
  const api = window.electronAPI
  const games = new Map<string, {game: ReturnType<typeof gameFromFile>; duration: number}>()
  for (const slide of plan.slides) {
    const picks = slide.kind === 'play' ? [slide.pick] : slide.kind === 'comparison' ? [slide.left, slide.right] : []
    for (const {game: saved, clip} of picks) {
      signal.throwIfAborted()
      let entry = games.get(saved.id)
      if (!entry) {
        const result = await api.seasonGame(saved.id).catch(() => null)
        signal.throwIfAborted()
        if (!result) throw new Error(`“${saved.name}” is unavailable. Reconnect the project in Games and retry.`)
        if (!result.source) throw new Error(`Locate the original video for “${saved.name}” in Games and retry.`)
        const game = gameFromFile(saved.id, result)
        const probe = await api.probeVideo(game.videoPath).catch(() => null)
        signal.throwIfAborted()
        if (!probe || 'error' in probe) throw new Error(`The video for “${saved.name}” could not be opened. Reconnect it in Games and retry.`)
        if ([saved.sourceDuration, game.sourceDuration].some(duration => duration && Math.abs(duration - probe.duration) > 0.5)) {
          throw new Error(`The footage for “${saved.name}” has a different duration. Locate the original video in Games and retry.`)
        }
        entry = {game, duration: probe.duration}
        games.set(saved.id, entry)
      }
      const current = entry.game.clips.find(candidate => candidate.id === clip.id)
      if (!current || current.start !== clip.start || current.end !== clip.end) {
        throw new Error(`“${clip.name}” changed in “${saved.name}”. Rebuild this export with the current play.`)
      }
      if (clip.start >= entry.duration || clip.end > entry.duration + 0.02) {
        throw new Error(`“${clip.name}” extends beyond the video for “${saved.name}”. Check the source in Games.`)
      }
    }
  }
  return {
    ...plan,
    slides: plan.slides.map(slide => mapPicks(slide, pick => {
      const {game} = games.get(pick.game.id)!
      return snapshotPick({game, clip: pick.clip})
    })),
  }
}
