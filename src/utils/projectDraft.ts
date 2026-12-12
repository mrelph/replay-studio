export type DraftStatus = 'clean' | 'pending' | 'writing' | 'ready' | 'failed'

interface DraftActions {
  snapshot: () => Promise<string>
  write: (json: string) => Promise<void>
  discard: () => Promise<void>
  status: (status: DraftStatus) => void
}

/** One in-flight snapshot and at most one follow-up. A manual save or new
 * document invalidates pending serialization before it can replace a draft.
 * The main process serializes writes and removals already sent over IPC. */
export class ProjectDraft {
  revision = 0
  dirty = false
  private epoch = 0
  private timer?: ReturnType<typeof setTimeout>
  private writing = false
  private queued = false

  constructor(private actions: DraftActions) {}

  edit = () => {
    this.dirty = true
    this.revision++
    this.actions.status('pending')
    if (!this.timer) this.timer = setTimeout(this.flush, 1500)
  }

  private flush = async () => {
    this.timer = undefined
    if (this.writing) {
      this.queued = true
      return
    }
    this.writing = true
    const { epoch, revision } = this
    this.actions.status('writing')
    try {
      const json = await this.actions.snapshot()
      if (epoch !== this.epoch) return
      await this.actions.write(json)
      if (revision === this.revision) this.actions.status('ready')
    } catch {
      if (revision === this.revision) {
        this.actions.status('failed')
        this.timer = setTimeout(this.flush, 15000)
      }
    } finally {
      this.writing = false
      if (this.queued) {
        this.queued = false
        void this.flush()
      }
    }
  }

  stop() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.queued = false
    this.epoch++
    this.revision++
  }

  async clear(expected = this.revision) {
    if (expected !== this.revision) return false
    this.stop()
    const revision = this.revision
    try {
      await this.actions.discard()
    } catch (error) {
      if (this.dirty && revision === this.revision) this.edit()
      throw error
    }
    if (revision !== this.revision) return false
    this.dirty = false
    this.actions.status('clean')
    return true
  }
}
