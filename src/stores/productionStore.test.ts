import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProductionPaused, renderProduction } from '@/export/production'
import { createProductionStore } from './productionStore'
import type { ProductionPick, ProductionPlan } from '@/types/production'

vi.mock('@/export/production', () => ({ ProductionPaused: class extends Error {}, renderProduction: vi.fn() }))

const render = vi.mocked(renderProduction)
const source: ProductionPick = {
  game: {
    id: '/games/a.rsproj', projectPath: '/games/a.rsproj', name: 'Hawks',
    videoPath: '/games/a.mp4', videoUrl: 'local-video://video/a.mp4', sourceDuration: 9,
  },
  clip: {id: 'clip-1', name: 'Breakout', start: 2, end: 4},
}
const cardBrand = {team: 'Hawks', primary: '#123d53', accent: '#6de6d1', logo: ''}
const plan = (title: string): ProductionPlan => ({
  title, drawings: false, narration: false, transitions: 'cut', cardBrand,
  slides: [{kind: 'card', title: 'Discussion', seconds: 5, pauseAfter: true, design: {kind: 'discussion', subtitle: 'Where is the outlet?'}}],
})

describe('season export queue', () => {
  beforeEach(() => {
    localStorage.clear()
    render.mockReset()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('serializes encodes, cancels waiting jobs and retries only the failed export', async () => {
    let finish!: () => void
    render.mockImplementationOnce(() => new Promise(resolve => {finish = () => resolve({path: 'a.mp4', starts: [0]})}))
      .mockRejectedValueOnce(new Error('Drive disconnected'))
      .mockResolvedValueOnce({path: 'b.mp4', starts: [0]})
    const state = createProductionStore().getState
    for (const title of ['A', 'B', 'C']) state().queue(plan(title), 'folder')
    expect(render).toHaveBeenCalledTimes(1)
    state().cancel(state().jobs[2].id)
    finish()
    await vi.waitFor(() => expect(state().jobs.map(j => j.status)).toEqual(['ready', 'failed', 'cancelled']))
    const reopened = createProductionStore().getState
    expect(reopened().jobs.map(j => [j.plan.title, j.status, j.detail])).toEqual([['B', 'failed', 'Drive disconnected']])
    state().retry(state().jobs[1].id)
    await vi.waitFor(() => expect(state().jobs[1].status).toBe('ready'))
    expect(render.mock.calls.map(c => c[0].title)).toEqual(['A', 'B', 'B'])
    expect(createProductionStore().getState().jobs).toEqual([])
  })

  it('reopens active and waiting exports in order and waits for explicit resume', async () => {
    render.mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({path: 'b.mp4', starts: [0]})
    const state = createProductionStore().getState
    state().queue(plan('A'), 'folder')
    state().queue(plan('Temporary'), 'preview')
    state().queue({...plan('B'), intro: {title: 'B', context: '2026 season', brand: cardBrand}}, 'dialog')
    const reopened = createProductionStore().getState
    expect(reopened().jobs.map(j => [j.plan.title, j.status])).toEqual([['A', 'interrupted'], ['B', 'interrupted']])
    expect(render).toHaveBeenCalledTimes(1)
    reopened().retry(reopened().jobs[1].id)
    await vi.waitFor(() => expect(reopened().jobs[1].status).toBe('ready'))
    expect(render.mock.calls[1][0]).toEqual({
      ...plan('B'), intro: {title: 'B', context: '2026 season', brand: cardBrand},
    })
    expect(render.mock.calls[1][1]).toBe('dialog')
    reopened().dismiss(reopened().jobs[0].id)
    expect(createProductionStore().getState().jobs).toEqual([])
  })

  it('blocks revised cuts and reauthorizes reconnected projects before retrying', async () => {
    const projectPath = '/reconnected/a.rsproj'
    const videoPath = '/reconnected/a.mp4'
    const project = (end: number) => ({
      projectPath, source: videoPath,
      json: JSON.stringify({version: '1.6', annotations: [], name: 'Hawks', sourceDuration: 9,
        clips: [{...source.clip, end}, {...source.clip, id: 'clip-2', start: 1}]}),
    })
    const seasonGame = vi.fn().mockResolvedValueOnce(project(6)).mockResolvedValueOnce(project(4))
    const probeVideo = vi.fn().mockResolvedValue({duration: 9})
    vi.stubGlobal('electronAPI', {seasonGame, probeVideo})
    render.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({path: 'a.mp4', starts: [0]})
    const original = {...plan('A'), slides: [
      ...plan('A').slides,
      {kind: 'comparison', title: 'Breakout comparison', left: source,
        right: {...source, clip: {...source.clip, id: 'clip-2', start: 1}}},
    ]} satisfies ProductionPlan
    createProductionStore().getState().queue(original, 'folder')
    const reopened = createProductionStore().getState
    const {id} = reopened().jobs[0]
    reopened().retry(id)
    await vi.waitFor(() => expect(reopened().jobs[0]).toMatchObject({
      status: 'failed', detail: '“Breakout” changed in “Hawks”. Rebuild this export with the current play.',
    }))
    expect(render).toHaveBeenCalledTimes(1)
    reopened().retry(id)
    await vi.waitFor(() => expect(reopened().jobs[0].status).toBe('ready'))
    expect(seasonGame.mock.calls).toEqual([[source.game.id], [source.game.id]])
    expect(probeVideo.mock.calls).toEqual([[videoPath], [videoPath]])
    expect(render.mock.calls[1][0].slides[1]).toMatchObject({
      kind: 'comparison', left: {game: {id: source.game.id, projectPath, videoPath}, clip: source.clip},
      right: {game: {id: source.game.id, projectPath, videoPath}, clip: {id: 'clip-2', start: 1, end: 4}},
    })
  })

  it('exposes damaged records and unavailable queue storage', () => {
    render.mockImplementation(() => new Promise(() => {}))
    createProductionStore().getState().queue(plan('A'), 'folder')
    localStorage.setItem('replay-export-queue-v1:damaged', '{')
    const reopened = createProductionStore().getState
    expect(reopened().jobs).toHaveLength(1)
    expect(reopened().storageError).toBe('Some saved exports could not be read.')

    const unwritable = createProductionStore(() => {
      throw new Error('Storage unavailable')
    }).getState
    expect(unwritable().storageError).toBe('Could not read the saved export queue.')
    unwritable().queue(plan('B'), 'folder')
    expect(unwritable().storageError).toBe('Could not save the export queue. Recent changes may be missing after restart.')
  })

  it('preserves an export when the renderer receives a pause during quit', async () => {
    render.mockRejectedValueOnce(new ProductionPaused())
    const state = createProductionStore().getState
    state().queue(plan('A'), 'folder')
    state().queue(plan('B'), 'folder')
    await vi.waitFor(() => expect(state().jobs[0].status).toBe('interrupted'))
    expect(render).toHaveBeenCalledTimes(1)
    expect(createProductionStore().getState().jobs.map(j => j.status)).toEqual(['interrupted', 'interrupted'])
  })
})
