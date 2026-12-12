// @vitest-environment node
import { it, expect } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SeasonLibrary } from './seasonLibrary'
it('keeps membership past recent history limits and serializes concurrent edits without touching files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'season-index-'))
  try {
    const library = new SeasonLibrary(dir)
    const files = Array.from({length:12}, (_,i)=>path.join(dir,i+'.rsproj'))
    await fs.writeFile(files[0],'original')
    await Promise.all([library.update(files.slice(0,8)),library.update(files.slice(7))])
    expect(await new SeasonLibrary(dir).list()).toEqual(files)
    await library.link(files[0],'old.mp4','new.mp4')
    expect(await new SeasonLibrary(dir).linked(files[0],'old.mp4')).toBe('new.mp4')
    expect(await library.linked(files[0],'other.mp4')).toBeNull()
    expect(await library.update([],files[0])).toEqual(files.slice(1))
    expect(await library.linked(files[0],'old.mp4')).toBeNull()
    expect(await fs.readFile(files[0],'utf8')).toBe('original')
  } finally { await fs.rm(dir,{recursive:true,force:true}) }
})

it('keeps the original game identity and video link when a project moves', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'season-reconnect-'))
  try {
    const library = new SeasonLibrary(dir)
    const old = path.join(dir, 'old.rsproj')
    const moved = path.join(dir, 'new.rsproj')
    const other = path.join(dir, 'other.rsproj')
    const imported = 'V:\\season\\imported.rsproj'
    await library.update([old, other])
    await library.link(old, 'original.mp4', '/elsewhere/source.mp4')
    await expect(library.reconnect(old, other)).rejects.toThrow('already belongs')
    await library.reconnect(old, moved)
    await library.update([moved])
    const reopened = new SeasonLibrary(dir)
    expect(await reopened.list()).toEqual([old, other])
    expect(await reopened.fileFor(old)).toBe(moved)
    expect(await reopened.hasFile(old)).toBe(false)
    expect(await reopened.hasFile(moved)).toBe(true)
    expect(await reopened.linked(moved, 'original.mp4')).toBe('/elsewhere/source.mp4')
    expect(await reopened.fileFor(imported)).toBeUndefined()
    await reopened.reconnect(imported, path.join(dir, 'approved.rsproj'))
    expect(await library.list()).toEqual([old, other, imported])
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
})
