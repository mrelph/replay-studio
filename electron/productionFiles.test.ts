// @vitest-environment node
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { ProductionFiles } from './productionFiles'

it('reserves only exact temporary outputs and releases parts before playback',async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'production-test-'))
  try {
    const files = new ProductionFiles(temp)
    const id = await files.begin()
    const part = files.part(id)
    const movie = files.preview(id)
    expect(files.allows(part)).toBe(true)
    expect(files.allows(movie)).toBe(false)
    expect(files.allows(path.join(path.dirname(part), 'other.mp4'))).toBe(false)
    await fs.writeFile(part,'part')
    await fs.writeFile(movie,'preview')
    await files.release(id,true)
    expect(files.allows(part)).toBe(false)
    expect(await fs.readdir(path.dirname(part))).toEqual(['presentation.mp4'])
    await files.release(id)
    expect(await fs.readdir(temp)).toEqual([])
    expect(() => files.part(id)).toThrow()
  } finally {
    await fs.rm(temp,{recursive:true,force:true})
  }
})
