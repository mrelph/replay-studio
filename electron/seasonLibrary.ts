import fs from 'node:fs/promises'
import path from 'node:path'
import { replaceFile } from './projectFiles'

interface Entry { id: string; file: string }

/** Local membership is independent of the eight most recently edited projects. */
export class SeasonLibrary {
  private file: string
  private links: string
  private pending = Promise.resolve()
  constructor(root: string) {
    this.file = path.join(root, 'season-projects.json')
    this.links = path.join(root, 'season-links.json')
  }
  private async entries(): Promise<Entry[]> {
    try {
      const paths: unknown = JSON.parse(await fs.readFile(this.file, 'utf8'))
      if (!Array.isArray(paths)) throw new Error('Invalid season library')
      return paths.flatMap((item: unknown) => {
        if (typeof item === 'string') return path.isAbsolute(item) ? [{ id: item, file: item }] : []
        if (!item || typeof item !== 'object') return []
        const entry = item as Partial<Entry>
        return typeof entry.id === 'string' && typeof entry.file === 'string' && path.isAbsolute(entry.file)
          ? [{ id: entry.id, file: entry.file }] : []
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }
  async list() {
    return (await this.entries()).map(({ id }) => id)
  }
  async fileFor(id: string) {
    return (await this.entries()).find((entry) => entry.id === id)?.file
  }
  async hasFile(file: string) {
    return (await this.entries()).some((entry) => entry.file === file)
  }
  private writeEntries(entries: Entry[]) {
    return replaceFile(this.file, JSON.stringify(entries.map(({ id, file }) => id === file ? file : { id, file })))
  }
  private enqueue<T>(run: () => Promise<T>) {
    const job = this.pending.then(run)
    this.pending = job.then(() => undefined, () => undefined)
    return job
  }
  private async readLinks(): Promise<Record<string, { stored: string, source: string }>> {
    try {
      const data = JSON.parse(await fs.readFile(this.links, 'utf8'))
      if (data && typeof data === 'object' && !Array.isArray(data)) return data
      return {}
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw error
    }
  }
  async linked(file: string, stored: string) {
    const id = (await this.entries()).find((entry) => entry.file === file)?.id ?? file
    const link = (await this.readLinks())[id]
    return link?.stored === stored && typeof link.source === 'string' ? link.source : null
  }
  async link(file: string, stored: string, source: string) {
    return this.enqueue(async () => {
      const links = await this.readLinks()
      links[file] = {stored, source}
      await replaceFile(this.links, JSON.stringify(links))
    })
  }
  async update(add: string[], remove?: string) {
    return this.enqueue(async () => {
      const entries = (await this.entries()).filter(({ id }) => id !== remove)
      for (const file of add) {
        if (!entries.some((entry) => entry.file === file || entry.id === file)) entries.push({ id: file, file })
      }
      await this.writeEntries(entries)
      if (remove) await this.readLinks().then(async (links) => {
        if (!links[remove]) return
        delete links[remove]
        await replaceFile(this.links, JSON.stringify(links))
      }).catch(() => undefined)
      return entries.map(({ id }) => id)
    })
  }
  reconnect(id: string, file: string) {
    return this.enqueue(async () => {
      if (!path.isAbsolute(file)) throw new Error('Choose an absolute project path.')
      const entries = await this.entries()
      if (entries.some((entry) => entry.id !== id && (entry.file === file || entry.id === file))) {
        throw new Error('This file already belongs to another game in the season library.')
      }
      const index = entries.findIndex((entry) => entry.id === id)
      if (index < 0) entries.push({ id, file })
      else entries[index] = { id, file }
      await this.writeEntries(entries)
      return file
    })
  }
}
