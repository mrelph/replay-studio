import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ProjectDraft } from './projectDraft'

function setup() {
  const actions = {
    snapshot: vi.fn(async () => 'draft'),
    write: vi.fn(async () => {}),
    discard: vi.fn(async () => {}),
    status: vi.fn(),
  }
  return { draft: new ProjectDraft(actions), ...actions }
}
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('coalesces edits without starving continuous work or marking the document saved', async () => {
  const { draft, write, status } = setup()
  draft.edit()
  await vi.advanceTimersByTimeAsync(1000)
  draft.edit()
  await vi.advanceTimersByTimeAsync(500)
  expect(write).toHaveBeenCalledOnce()
  expect(write).toHaveBeenCalledWith('draft')
  expect(draft.dirty).toBe(true)
  expect(status).toHaveBeenLastCalledWith('ready')
})

it('does not resurrect a discarded draft when narration finishes serializing', async () => {
  const { draft, snapshot, write } = setup()
  let release!: (json: string) => void
  snapshot.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  draft.edit()
  await vi.advanceTimersByTimeAsync(1500)
  expect(await draft.clear()).toBe(true)
  release('stale')
  await vi.advanceTimersByTimeAsync(2000)
  expect(write).not.toHaveBeenCalled()
  expect(draft.dirty).toBe(false)
})

it('preserves new changes during a manual save or a pending discard', async () => {
  const { draft, discard, write } = setup()
  draft.edit()
  const revision = draft.revision
  draft.edit()
  expect(await draft.clear(revision)).toBe(false)
  expect(discard).not.toHaveBeenCalled()
  const pending = draft.clear()
  draft.edit()
  expect(await pending).toBe(false)
  await vi.advanceTimersByTimeAsync(1500)
  expect(write).toHaveBeenCalledOnce()
  expect(draft.dirty).toBe(true)
})

it('keeps the close guard after a failed write and retries', async () => {
  const { draft, status, write } = setup()
  write.mockRejectedValueOnce(new Error('disk full'))
  draft.edit()
  await vi.advanceTimersByTimeAsync(1500)
  expect(status).toHaveBeenLastCalledWith('failed')
  expect(draft.dirty).toBe(true)
  await vi.advanceTimersByTimeAsync(15000)
  expect(write).toHaveBeenCalledTimes(2)
  expect(status).toHaveBeenLastCalledWith('ready')
})
