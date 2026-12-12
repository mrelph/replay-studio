import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useClipStore } from '@/stores/clipStore'
import { useCoachingStore } from '@/stores/coachingStore'
import { useSmartCollectionStore } from '@/stores/smartCollectionStore'
import ClipPanel from './ClipPanel'

describe('Clip library', () => {
  let host: HTMLDivElement
  let root: Root
  const onExportClips = vi.fn()
  const onExportReel = vi.fn()
  const roster = useCoachingStore.getState().roster

  beforeEach(async () => {
    vi.clearAllMocks()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    useSmartCollectionStore.getState().setCollections(undefined)
    useCoachingStore.setState({ roster: [{ number: '8', name: 'Léa Robertson-Sutherland', tag: '#8 Léa Robertson-~37cc0' }] })
    useClipStore.getState().setClips([
      { id: 'a', name: 'Entry', tags: ['Positive'], notes: 'Weak side', start: 1, end: 3, color: '#abcdef' },
      { id: 'b', name: 'Rush', tags: ['#8 Léa Robertson-~37cc0', 'Positive', 'Teaching'], notes: 'Watch the line change', start: 5, end: 7, color: '#abcdef' },
      { id: 'c', name: 'Recovery', tags: ['Teaching'], notes: 'Gap control', start: 3, end: 4, color: '#abcdef' },
    ])
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(createElement(ClipPanel, { videoSrc: '', isOpen: true, onToggle: vi.fn(), onExportClips, onExportReel })))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    useClipStore.getState().setClips([])
    useCoachingStore.setState({ roster })
  })

  const list = () => host.querySelector<HTMLUListElement>('[aria-label="Clips"]')!
  const rows = () => [...list().querySelectorAll('li')].map((row) => row.dataset.reviewClip)

  async function click(selector: string) {
    const button = host.querySelector<HTMLElement>(selector)
    expect(button).not.toBeNull()
    await act(async () => button!.click())
  }

  async function setText(label: string, value: string) {
    const input = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }

  async function setSelection(label: string, value: string) {
    const input = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!
    await act(async () => {
      input.value = value
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }

  it('round-trips criteria through a smart collection and passes the exact filtered clips to export', async () => {
    const positive = 'details button[title="Positive"]'
    const teaching = 'details button[title="Teaching"]'
    await click(positive)
    await click(teaching)
    expect(rows()).toEqual(['a', 'b', 'c'])
    await setSelection('Tag match mode', 'all')
    expect(rows()).toEqual(['b'])
    await setText('Search clips', 'Sutherland line change')
    expect(rows()).toEqual(['b'])
    await click('[aria-label="Save smart collection"]')
    await setText('Collection name', 'Good changes')
    await click('button[type="submit"]')
    const [collection] = useSmartCollectionStore.getState().collections
    expect(collection).toMatchObject({ name: 'Good changes', filter: { query: 'Sutherland line change', tags: ['positive', 'teaching'], match: 'all' } })

    await setSelection('Smart collections', '')
    expect(rows()).toEqual(['a', 'b', 'c'])
    await setSelection('Smart collections', `collection:${collection.id}`)
    expect(rows()).toEqual(['b'])
    await click('[aria-label="Export clips"]')
    await click('[aria-label="Reel builder"]')
    expect(onExportClips).toHaveBeenCalledWith(['b'])
    expect(onExportReel).toHaveBeenCalledWith(['Positive', 'Teaching'], ['b'], 'Good changes')
  })

  it('bulk edits only visible selected clips and keeps keyboard review available in the grid', async () => {
    await setText('Search clips', 'Teaching')
    await click('[aria-label="Thumbnail grid"]')
    expect(list().classList.contains('grid')).toBe(true)
    await click('button[aria-label="Bulk edit clips"]')
    await click('form[aria-label="Bulk edit clips"] input[type="checkbox"]')
    await setText('Bulk tag', 'Improvement')
    await click('form[aria-label="Bulk edit clips"] button[type="submit"]')
    expect(useClipStore.getState().clips.map((clip) => clip.tags.includes('Improvement'))).toEqual([false, true, true])

    const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
    await act(async () => list().dispatchEvent(down))
    expect(useClipStore.getState().selectedClipId).toBe('b')
    await act(async () => list().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })))
    expect(useClipStore.getState().selectedClipId).toBe('c')
    expect(down.defaultPrevented).toBe(true)
  })
})
