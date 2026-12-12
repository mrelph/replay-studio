import type { ProductionPick, ProductionPlan } from '@/types/production'
import { renderSlide } from '@/components/Presentation/cards'
import { drawIntro } from '@/components/Season/drawIntro'
import { MAX_SEASON_REEL_CLIPS, type SeasonReelClip, type SeasonReelRequest } from '@/types/seasonExport'
import { importProjectFromJSON, restoreVoiceClips } from '@/utils/projectSerializer'
import { restoreDrawings } from '@/utils/restoreDrawings'
import { sanitizeSpeedRegions } from '@/utils/speedRegions'
import { renderClip } from './clipRenderer'

export type OutputMode = NonNullable<SeasonReelRequest['target']>
export type Progress = (percent: number, detail: string) => void
export interface ProductionResult {
  path: string
  starts: number[]
  previewId?: string
}

export class ProductionPaused extends Error {}

async function loadGame({game}: ProductionPick, plan: ProductionPlan) {
  const api = window.electronAPI
  const read = await api.readFile(game.projectPath)
  if (!read.success || !read.content) throw new Error('Cannot read ' + game.name + '. Refresh Games and retry.')
  const project = importProjectFromJSON(read.content)
  const probe = await api.probeVideo(game.videoPath)
  if ('error' in probe) throw new Error(probe.error)
  if (project.sourceDuration && Math.abs(project.sourceDuration - probe.duration) > 0.5) {
    throw new Error(game.name + ' has different footage. Refresh Games before exporting.')
  }
  const { restoredAnnotations, skippedCount } = await restoreDrawings(project)
  if (plan.drawings && skippedCount) throw new Error(game.name + ' has unreadable graphics. Check the project before exporting.')
  const voice = restoreVoiceClips(plan.narration ? project.voiceClips : [], project.voiceRecordings)
  if (plan.narration && voice.clips.length !== (project.voiceClips?.length ?? 0)) {
    throw new Error('Some saved commentary could not be read in ' + game.name)
  }
  const speedRegions = sanitizeSpeedRegions(project.speedRegions, probe.duration, probe.fps)
  return { project, probe, annotations: restoredAnnotations, voice, speedRegions, id: game.id }
}

type Source = Pick<SeasonReelClip,'videoPath'|'start'|'end'>

/** Offscreen renders use detached project objects, never the editor's open drawing or recording stores. */
export async function renderProduction(plan: ProductionPlan, target: OutputMode, signal: AbortSignal, update: Progress): Promise<ProductionResult> {
  if (!plan.slides.length || plan.slides.length > MAX_SEASON_REEL_CLIPS) throw new Error('Choose 1–' + MAX_SEASON_REEL_CLIPS + ' slides.')
  const api = window.electronAPI
  const id = await api.beginProduction()
  let preview = false
  const prepareShare = plan.drawings || plan.narration ? 65 : 10
  const clips: SeasonReelClip[] = []
  const prepared = new Map<string,Source>()
  // Retain at most one decoded project, even for a full season of narrated games.
  let loaded: Awaited<ReturnType<typeof loadGame>> | undefined
  const cancel = () => { void api.cancelSeasonReel(id).catch(() => undefined) }
  const unsubscribe = api.onSeasonReelProgress(event => {
    if (event.id === id) update(prepareShare + (100 - prepareShare) * event.percent / 100, event.detail)
  })
  signal.addEventListener('abort', cancel)
  try {
    async function source(pick: ProductionPick, from: number, weight: number): Promise<Source> {
      signal.throwIfAborted()
      const { game, clip } = pick
      if (!game.videoUrl) throw new Error('Locate the video for ' + game.name + ' in Games.')
      if (!plan.drawings && !plan.narration) return { videoPath:game.videoPath, start:clip.start, end:clip.end }
      const key = JSON.stringify([game.id, clip.id, clip.start, clip.end])
      const cached = prepared.get(key)
      if (cached) return cached
      if (loaded?.id !== game.id) {
        loaded = undefined
        loaded = await loadGame(pick, plan)
      }
      const { project, probe, annotations, voice, speedRegions } = loaded
      if (!project.clips?.some(c => c.id === clip.id && c.start === clip.start && c.end === clip.end)) {
        throw new Error('A saved play changed. Refresh Games and rebuild the sequence.')
      }
      signal.throwIfAborted()
      const outputPath = await api.productionPart(id)
      let duration = 0
      const result = await renderClip({
        clip, probe, sourcePath:game.videoPath, outputPath, annotations, speedRegions, camera:project.camera ?? [],
        quality:'high', includeDrawings:plan.drawings, voiceClips:voice.clips,
        getAudio: key => voice.audio.get(key), voiceDuck:project.audioMix?.duck, audioMix:project.audioMix,
        onDuration: seconds => {duration = seconds},
        onProgress: p => update(from + p * weight / 100, 'Rendering ' + clip.name), signal,
      })
      signal.throwIfAborted()
      if (!result.success || !duration) throw new Error(result.error || 'Could not render ' + clip.name)
      const part = {videoPath:outputPath, start:0, end:duration}
      prepared.set(key, part)
      return part
    }
    signal.throwIfAborted()
    const intro = plan.intro
    const introPng = intro ? await drawIntro(intro.title, intro.context, intro.brand) : null
    const step = prepareShare / plan.slides.length
    for (const [index, slide] of plan.slides.entries()) {
      signal.throwIfAborted()
      const title = slide.title.slice(0, 200)
      update(index * step, 'Preparing ' + (index + 1) + ' of ' + plan.slides.length)
      if (slide.kind === 'card') {
        if (!plan.cardBrand) throw new Error('Presentation card is missing its design.')
        const cardPng = await renderSlide({ ...slide.design, title: slide.title }, plan.cardBrand)
        clips.push({title, cardPng, videoPath:'', start:0, end:slide.seconds})
      } else if (slide.kind === 'comparison') {
        const left = await source(slide.left,index*step,step/2)
        const compare = await source(slide.right,(index+0.5)*step,step/2)
        clips.push({...left, compare, title})
      } else clips.push({...await source(slide.pick,index*step,step), title})
    }
    signal.throwIfAborted()
    update(prepareShare, 'Joining chapters')
    const result = await api.exportSeasonReel({id, productionId:id, target, clips, title:plan.title.trim().slice(0,120), introPng, transitions:plan.transitions})
    if (result.status === 'paused') throw new ProductionPaused()
    if (result.status === 'cancelled') throw new DOMException('Cancelled','AbortError')
    if (result.status === 'error') throw new Error(result.error)
    if (target === 'preview') signal.throwIfAborted()
    preview = target === 'preview'
    return {path:result.path, starts:result.starts ?? [], previewId:preview ? id : undefined}
  } finally {
    signal.removeEventListener('abort', cancel)
    unsubscribe()
    await api.releaseProduction(id, preview).catch(error => console.warn('Production cleanup',error))
  }
}
