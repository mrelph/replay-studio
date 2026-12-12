import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

/** Only files allocated here can become temporary destinations for clip encodes. */
export class ProductionFiles {
  private jobs = new Map<string, { root: string; parts: Set<string>; done?: boolean }>()
  constructor(private temp: string) {}

  get active() {
    return Array.from(this.jobs.values()).some(job => !job.done)
  }

  async begin() {
    const id = randomUUID()
    const root = await fs.mkdtemp(path.join(await fs.realpath(this.temp), 'replay-show-'))
    this.jobs.set(id, { root, parts: new Set() })
    return id
  }

  part(id: string) {
    const job = this.jobs.get(id)
    if (!job) throw new Error('Production is no longer open.')
    const file = path.join(job.root, randomUUID() + '.mp4')
    job.parts.add(file)
    return file
  }

  allows(file: string) {
    return Array.from(this.jobs.values()).some(job => job.parts.has(file))
  }

  preview(id: string) {
    const job = this.jobs.get(id)
    if (!job) throw new Error('Presentation is no longer open.')
    return path.join(job.root, 'presentation.mp4')
  }

  async release(id: string, keepPreview = false) {
    const job = this.jobs.get(id)
    if (!job) return
    if (keepPreview) {
      await Promise.all(Array.from(job.parts, file => fs.rm(file, {force:true})))
      job.parts.clear()
      job.done = true
    } else {
      await fs.rm(job.root, {recursive:true, force:true, maxRetries:3})
      this.jobs.delete(id)
    }
  }

  async clear(unregister: (file:string) => void) {
    await Promise.all(Array.from(this.jobs.keys(), id => {
      unregister(this.preview(id))
      return this.release(id)
    }))
  }
}
