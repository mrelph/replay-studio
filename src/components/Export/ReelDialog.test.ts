import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ReelDialog from './ReelDialog'
import { renderReel } from '@/export/reelRenderer'
import { useClipPrefsStore } from '@/stores/clipPrefsStore'
import { useClipStore } from '@/stores/clipStore'
import { useReelStore } from '@/stores/reelStore'

vi.mock('@/export/reelRenderer', () => ({ renderReel: vi.fn() }))
vi.mock('@/voice/takeRecording', () => ({ exportBlockedByTake: () => false }))

describe('Highlight Reel Builder', () => {
  let host: HTMLDivElement
  let root: Root
  const close = vi.fn()
  const dirtyChanged = vi.fn()
  const clips = [
    { id: 'a', name: 'First shot', start: 1, end: 3, tags: ['Player 19'], color: '#fff', notes: '' },
    { id: 'b', name: 'Second shot', start: 4, end: 7, tags: ['PLAYER 19'], color: '#fff', notes: '' },
    { id: 'c', name: 'Zone entry', start: 10, end: 13, tags: ['Entry'], color: '#fff', notes: '' },
  ]

  beforeEach(async () => {
    vi.clearAllMocks()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    useClipStore.getState().setClips(clips)
    useReelStore.getState().load(undefined)
    useClipPrefsStore.setState({ reelTitleCards: false, reelCardSeconds: 2, reelSaveIndividual: false })
    vi.stubGlobal('electronAPI', {
      resolveVideoPath: vi.fn().mockResolvedValue('/videos/game.mp4'),
      probeVideo: vi.fn().mockResolvedValue({ width: 1280, height: 720, fps: 30, duration: 30, hasAudio: true }),
      getExportFolder: vi.fn().mockResolvedValue({ path: '/exports', isDefault: true, usable: true }),
      onExportFolderChanged: () => () => undefined,
    })
    vi.mocked(renderReel).mockResolvedValue({ success: true, keptClips: {} })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(createElement(ReelDialog, {
      onClose: close, onDirtyChange: dirtyChanged, videoSrc: 'local-video://test', initialTags: ['Player 19'],
    })))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    useClipStore.getState().setClips([])
    vi.unstubAllGlobals()
  })

  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
  const picker = () => dialog().querySelector<HTMLSelectElement>('#reel-picker')!
  const sequence = () => [...dialog().querySelectorAll('[aria-label="Clips in reel order"] [aria-pressed]')]
    .map((button) => button.getAttribute('aria-label'))

  async function click(label: string) {
    const button = [...dialog().querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === label)
    expect(button).toBeDefined()
    await act(async () => button!.click())
  }

  async function setText(selector: string, value: string) {
    const input = dialog().querySelector<HTMLInputElement>(selector)!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  async function select(value: string) {
    await act(async () => {
      picker().value = value
      picker().dispatchEvent(new Event('change', { bubbles: true }))
    })
  }

  async function dragClip(from: number, to: number) {
    const rows = dialog().querySelectorAll('[aria-label="Clips in reel order"] > li')
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn() }
    const dragEvent = (type: string) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })
    await act(async () => rows[from].querySelector('[draggable="true"]')!.dispatchEvent(dragEvent('dragstart')))
    await act(async () => rows[to].dispatchEvent(dragEvent('dragover')))
    await act(async () => rows[to].dispatchEvent(dragEvent('drop')))
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'c')
  }

  it('starts with the tag-filtered clips and saves their edited order and card options', async () => {
    expect(sequence()).toEqual(['Preview First shot', 'Preview Second shot'])
    expect(dialog().querySelector('[aria-label="Add Zone entry to reel"]')).not.toBeNull()
    await click('Move Second shot up')
    await click('Add Zone entry to reel')
    await dragClip(2, 1)
    await act(async () => dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
    await setText('[aria-label="Title card seconds"]', '3.5')
    expect(picker().disabled).toBe(true)
    expect(dirtyChanged).toHaveBeenLastCalledWith(true)
    await click('Save reel')

    const [saved] = useReelStore.getState().reels
    expect(saved).toMatchObject({ name: 'Player 19', clipIds: ['b', 'c', 'a'], options: { titleCards: true, cardSeconds: 3.5 } })
    expect(picker().disabled).toBe(false)
    expect(dirtyChanged).toHaveBeenLastCalledWith(false)
    await select('')
    expect(sequence()).toEqual(['Preview First shot', 'Preview Second shot'])
    await setText('#reel-name', 'Review session')
    await click('Save reel')
    expect(useReelStore.getState().reels).toHaveLength(2)
    await select(saved.id)
    expect(sequence()).toEqual(['Preview Second shot', 'Preview Zone entry', 'Preview First shot'])

    await click('Export MP4')
    const [exportOptions] = vi.mocked(renderReel).mock.calls[0]
    expect(exportOptions).toMatchObject({ outputPath: '/exports/Reel - Player 19.mp4' })
    expect(exportOptions.plan.parts.map((part) => [part.kind, part.clip.id])).toEqual([
      ['card', 'b'], ['clip', 'b'], ['card', 'c'], ['clip', 'c'], ['card', 'a'], ['clip', 'a'],
    ])
    expect(exportOptions.plan.parts[0].frameCount).toBe(105)
  })

  it('lets the editor save an updated reel when closing', async () => {
    await click('Save reel')
    const [saved] = useReelStore.getState().reels
    await click('Remove First shot from reel')
    await click('Close')
    expect(close).not.toHaveBeenCalled()
    await click('Save and close')
    expect(close).toHaveBeenCalledOnce()
    expect(useReelStore.getState().reels).toEqual([{ ...saved, clipIds: ['b'] }])
  })
})
