import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

/** Write beside the target so replacement never crosses a filesystem boundary. */
export async function replaceFile(file: string, content: string, beforeReplace?: () => Promise<void>) {
  const temp = path.join(path.dirname(file), '.replay-' + randomUUID() + '.tmp')
  const handle = await fs.open(temp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(content)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await beforeReplace?.()
    await fs.rename(temp, file)
  } catch (error) {
    await fs.unlink(temp).catch(() => undefined)
    throw error
  }
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

export class ProjectFiles {
  private chain = Promise.resolve()
  constructor(private root: string) {}

  private backup(file: string) {
    return path.join(this.root, 'previous', createHash('sha256').update(file).digest('hex') + '.rsproj')
  }

  private enqueue<T>(work: () => Promise<T>) {
    const result = this.chain.then(work)
    this.chain = result.then(() => undefined, () => undefined)
    return result
  }

  save(file: string, content: string) {
    return this.enqueue(() => replaceFile(file, content, async () => {
      let previous: string
      try { previous = await fs.readFile(file, 'utf8') }
      catch (error) { if (missing(error)) return; throw error }
      // Never replace a useful backup with a corrupt or unrelated file.
      if (previous === content || !isProject(previous)) return
      const backup = this.backup(file)
      await fs.mkdir(path.dirname(backup), { recursive: true })
      await replaceFile(backup, previous)
    }))
  }

  async previous(file: string) {
    try { return await fs.readFile(this.backup(file), 'utf8') }
    catch (error) { if (missing(error)) return null; throw error }
  }

  async recent(): Promise<string[]> {
    try {
      const files = JSON.parse(await fs.readFile(path.join(this.root, 'recent-projects.json'), 'utf8'))
      return Array.isArray(files) ? files.filter(f => typeof f === 'string' && path.isAbsolute(f)).slice(0, 8) : []
    } catch { return [] }
  }

  remember(file: string, remove = false) {
    return this.enqueue(async () => {
      const files = (await this.recent()).filter(f => f !== file)
      if (!remove) files.unshift(file)
      await fs.mkdir(this.root, { recursive: true })
      await replaceFile(path.join(this.root, 'recent-projects.json'), JSON.stringify(files.slice(0, 8)))
    })
  }
}

export function isProject(content: string) {
  try {
    const data = JSON.parse(content)
    return !!data?.version && Array.isArray(data.annotations)
  } catch { return false }
}

// A project can move between Windows, Linux and macOS. Only search its own folder.
export function adjacentVideo(file: string, stored: string) {
  const name = stored.split(/[\\/]/).pop()
  if (!name || name === '.' || name === '..' || name.includes(':')) return null
  return path.join(path.dirname(file), name)
}

export async function collectProject(parent: string, source: string, content: string) {
  const project = JSON.parse(content)
  const name = path.basename(source)
  const folder = await fs.mkdtemp(path.join(parent, 'Replay Studio - '))
  const file = path.join(folder, 'Project.rsproj')
  const copy = path.join(folder, name)
  try {
    const original = await fs.stat(source)
    await fs.copyFile(source, copy, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
    const after = await fs.stat(source)
    if (original.size !== (await fs.stat(copy)).size || original.size !== after.size || original.mtimeMs !== after.mtimeMs) {
      throw new Error('The source changed during collection. Please retry.')
    }
    await replaceFile(file, JSON.stringify({ ...project, videoPath: name }, null, 2))
    return file
  } catch (error) {
    await fs.unlink(copy).catch(() => undefined)
    await fs.rmdir(folder).catch(() => undefined)
    throw error
  }
}
