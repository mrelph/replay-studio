import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

/** A single project snapshot owned by the main process. The renderer supplies only its contents. */
export class RecoveryDraft {
  private readonly file: string
  private pending: Promise<void> = Promise.resolve()

  constructor(private readonly directory: string) {
    this.file = path.join(directory, 'recovery-draft.rsproj')
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation)
    this.pending = result.then(() => undefined, () => undefined)
    return result
  }

  read(): Promise<string | null> {
    return this.enqueue(async () => {
      try {
        return await fs.readFile(this.file, 'utf8')
      } catch (error) {
        if (!isMissing(error)) throw error
        return null
      }
    })
  }

  write(content: string): Promise<void> {
    return this.enqueue(async () => {
      await fs.mkdir(this.directory, { recursive: true })
      const temporaryFile = `${this.file}.${randomUUID()}.tmp`
      const handle = await fs.open(temporaryFile, 'wx', 0o600)
      try {
        try {
          await handle.writeFile(content, 'utf8')
          await handle.sync()
        } finally {
          await handle.close()
        }
        // The old draft stays complete until the replacement is ready to read.
        await fs.rename(temporaryFile, this.file)
      } catch (error) {
        await fs.unlink(temporaryFile).catch(() => undefined)
        throw error
      }
    })
  }

  discard(): Promise<void> {
    return this.enqueue(async () => {
      try {
        await fs.unlink(this.file)
      } catch (error) {
        if (!isMissing(error)) throw error
      }
    })
  }
}
