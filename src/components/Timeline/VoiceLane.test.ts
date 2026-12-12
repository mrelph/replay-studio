import { act, createElement, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import VoiceLane, { VoiceClipDetails, VoiceDuckSelect } from './VoiceLane'
import { useVoiceStore } from '@/stores/voiceStore'
import { playVoiceClip, stopVoice } from '@/voice/voicePlayback'
import { takeRunning } from '@/voice/takeRecording'
import type { VoiceClip } from '@/types/voice'

vi.mock('@/voice/voicePlayback', () => ({ playVoiceClip: vi.fn(), stopVoice: vi.fn() }))
vi.mock('@/voice/takeRecording', () => ({ takeRunning: vi.fn(() => false) }))

const playing: VoiceClip = { id: 'v1', startTime: 2, duration: 2.4, frozen: false, mime: 'audio/webm' }
const frozen: VoiceClip = { id: 'v2', startTime: 8, duration: 3, frozen: true, mime: 'audio/webm' }

const piece = (id: string, startTime: number, duration: number, frozen: boolean, offset: number, hold?: number): VoiceClip => ({
  id,
  startTime,
  duration,
  frozen,
  mime: 'audio/webm',
  take: { id: 't1', offset, ...(hold === undefined ? {} : { hold }) },
})
const takePieces = [piece('p1', 1, 3, false, 0), piece('p2', 4, 0, true, 3, 2), piece('p3', 4, 3, false, 5)]

describe('VoiceLane', () => {
  let root: Root
  let container: HTMLDivElement

  const render = async () => {
    const { clips, selectedId } = useVoiceStore.getState()
    const selected = clips.find((c) => c.id === selectedId)
    await act(async () =>
      root.render(
        createElement(
          Fragment,
          null,
          createElement(VoiceLane, { viewport: { start: 0, span: 20 }, topClass: 'top-8' }),
          createElement(VoiceDuckSelect),
          selected ? createElement(VoiceClipDetails, { clip: selected }) : null,
        ),
      ),
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    useVoiceStore.setState({ clips: [], selectedId: null, duck: 'low' })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('is absent with no clips', async () => {
    await render()
    expect(container.querySelector('[aria-label="Voice lane"]')).toBeNull()
  })

  it('renders a bar per clip with its title', async () => {
    useVoiceStore.setState({ clips: [playing, frozen] })
    await render()
    const bars = container.querySelectorAll('[role="button"]')
    expect(bars).toHaveLength(2)
    expect(bars[0].getAttribute('title')).toBe('Voice, 2.4s, over the video')
    expect(bars[1].getAttribute('title')).toBe('Voice, 3.0s, on a frozen frame')
    expect(bars[0].textContent).toBe('2.4s')
  })

  it('selects and plays on click, and clears on the lane background', async () => {
    useVoiceStore.setState({ clips: [playing, frozen] })
    await render()
    const bar = container.querySelector('[role="button"]') as HTMLElement
    await act(async () => bar.click())
    expect(useVoiceStore.getState().selectedId).toBe('v1')
    expect(playVoiceClip).toHaveBeenCalledWith(playing)
    await render()
    await act(async () => (container.querySelector('[aria-label="Voice lane"]') as HTMLElement).click())
    expect(useVoiceStore.getState().selectedId).toBeNull()
    expect(stopVoice).toHaveBeenCalled()
  })

  it('deletes the selected clip from its Delete button', async () => {
    useVoiceStore.setState({ clips: [playing], selectedId: 'v1' })
    await render()
    const del = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Delete') as HTMLElement
    await act(async () => del.click())
    expect(useVoiceStore.getState().clips).toHaveLength(0)
  })

  it('wraps the pieces of one take in one group, each piece still a button', async () => {
    useVoiceStore.setState({ clips: [playing, ...takePieces] })
    await render()
    const groups = container.querySelectorAll('[role="group"]')
    expect(groups).toHaveLength(1)
    expect(groups[0].getAttribute('aria-label')).toBe('Take, 3 pieces, 8.0s')
    expect(groups[0].querySelectorAll('[role="button"]')).toHaveLength(3)
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(4)
  })

  it('titles a frozen take piece by its hold', async () => {
    useVoiceStore.setState({ clips: takePieces })
    await render()
    const bars = container.querySelectorAll('[role="button"]')
    expect(bars[1].getAttribute('title')).toBe('Voice, 2.0s, on a frozen frame, part of a take')
    expect(bars[0].getAttribute('title')).toBe('Voice, 3.0s, over the video, part of a take')
  })

  it('a take piece is selected and played on click', async () => {
    useVoiceStore.setState({ clips: takePieces })
    await render()
    await act(async () => (container.querySelectorAll('[role="button"]')[2] as HTMLElement).click())
    expect(useVoiceStore.getState().selectedId).toBe('p3')
    expect(playVoiceClip).toHaveBeenCalledWith(takePieces[2])
  })

  it('has no group without a take', async () => {
    useVoiceStore.setState({ clips: [playing, frozen] })
    await render()
    expect(container.querySelector('[role="group"]')).toBeNull()
  })

  it('offers Delete and Delete take for a take piece', async () => {
    useVoiceStore.setState({ clips: [playing, ...takePieces], selectedId: 'p2' })
    await render()
    const names = [...container.querySelectorAll('button')].map((b) => b.textContent)
    expect(names).toContain('Delete')
    expect(names).toContain('Delete take')
    const del = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Delete') as HTMLElement
    await act(async () => del.click())
    expect(useVoiceStore.getState().clips.map((c) => c.id)).toEqual(['v1', 'p1', 'p3'])
  })

  it('Delete take removes every piece of the take', async () => {
    useVoiceStore.setState({ clips: [playing, ...takePieces], selectedId: 'p2' })
    await render()
    const del = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Delete take') as HTMLElement
    await act(async () => del.click())
    expect(useVoiceStore.getState().clips.map((c) => c.id)).toEqual(['v1'])
  })

  it('offers non-destructive edits and only the single-clip Delete for a release 1 clip', async () => {
    useVoiceStore.setState({ clips: [playing], selectedId: 'v1' })
    await render()
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Delete', 'Trim to range', 'Split at start', 'Re-record range'])
  })

  it('plays no preview on click or key while a take runs', async () => {
    vi.mocked(takeRunning).mockReturnValue(true)
    try {
      useVoiceStore.setState({ clips: [playing] })
      await render()
      const bar = container.querySelector('[role="button"]') as HTMLElement
      await act(async () => bar.click())
      await act(async () => {
        bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(playVoiceClip).not.toHaveBeenCalled()
    } finally {
      vi.mocked(takeRunning).mockReturnValue(false)
    }
  })

  it('plays a preview on Enter', async () => {
    useVoiceStore.setState({ clips: [playing] })
    await render()
    const bar = container.querySelector('[role="button"]') as HTMLElement
    await act(async () => {
      bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(playVoiceClip).toHaveBeenCalledWith(playing)
  })

  it('sets the duck from the select', async () => {
    useVoiceStore.setState({ clips: [playing] })
    await render()
    const select = container.querySelector('select') as HTMLSelectElement
    await act(async () => {
      select.value = 'off'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(useVoiceStore.getState().duck).toBe('off')
  })
})
