// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RecoveryDraft } from './recoveryDraft'

describe('RecoveryDraft', () => {
  let directory: string
  let draft: RecoveryDraft

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'replay-recovery-test-'))
    draft = new RecoveryDraft(directory)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(directory, { recursive: true, force: true })
  })

  it('round trips plain project JSON across app launches', async () => {
    const project = '{"videoPath":"/clips/game.mp4","notes":"Review first shift"}'
    await expect(draft.read()).resolves.toBeNull()
    await draft.write(project)

    const reopenedDraft = new RecoveryDraft(directory)
    await expect(reopenedDraft.read()).resolves.toBe(project)
    await reopenedDraft.discard()
    await expect(reopenedDraft.discard()).resolves.toBeUndefined()
    await expect(draft.read()).resolves.toBeNull()
  })

  it('applies writes, reads and discard in the order requested', async () => {
    const firstWrite = draft.write('first')
    const secondWrite = draft.write('second')
    const readBeforeDiscard = draft.read()
    const discard = draft.discard()
    const readAfterDiscard = draft.read()

    await expect(Promise.all([firstWrite, secondWrite, readBeforeDiscard, discard, readAfterDiscard]))
      .resolves.toEqual([undefined, undefined, 'second', undefined, null])
  })

  it('preserves the last complete draft when replacement fails and allows a retry', async () => {
    await draft.write('previous snapshot')
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('Could not replace the draft'))

    await expect(draft.write('replacement')).rejects.toThrow('Could not replace the draft')
    await expect(draft.read()).resolves.toBe('previous snapshot')
    await expect(fs.readdir(directory)).resolves.toEqual(['recovery-draft.rsproj'])

    await draft.write('retry')
    await expect(draft.read()).resolves.toBe('retry')
  })
})
