// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { ProjectFiles, adjacentVideo, collectProject, replaceFile } from './projectFiles'

const snapshot = (name: string) => JSON.stringify({ version: '1.8', name, annotations: [], reels: [{ id: name }] })

describe('local project files', () => {
  let root: string
  let file: string
  let projects: ProjectFiles
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'rs-files-'))
    file = path.join(root, 'game.rsproj')
    projects = new ProjectFiles(root)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('orders competing saves and retains the previous distinct project across launches', async () => {
    await Promise.all(['one', 'two', 'three', 'three'].map(name => projects.save(file, snapshot(name))))
    expect(await fs.readFile(file, 'utf8')).toBe(snapshot('three'))
    expect(await new ProjectFiles(root).previous(file)).toBe(snapshot('two'))
    await fs.writeFile(file, 'broken')
    await projects.save(file, snapshot('four'))
    expect(await projects.previous(file)).toBe(snapshot('two'))
  })

  it('leaves the original intact and cleans up an interrupted replacement', async () => {
    await projects.save(file, snapshot('one'))
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('disconnected'))
    await expect(replaceFile(file, 'two')).rejects.toThrow('disconnected')
    expect(await fs.readFile(file, 'utf8')).toBe(snapshot('one'))
    expect(await fs.readdir(root)).toEqual(['game.rsproj'])
  })

  it('maintains a bounded recent list with removal and deduplication', async () => {
    for (let i = 0; i < 10; i++) await projects.remember(file + i)
    await projects.remember(file + 5)
    expect((await projects.recent())[0]).toBe(file + 5)
    await projects.remember(file + 5, true)
    expect(await projects.recent()).toHaveLength(7)
    expect(await projects.recent()).not.toContain(file + 5)
  })

  it('keeps the collected project usable after moving the entire folder', async () => {
    const source = path.join(root, 'Hockey 01.mp4')
    await fs.writeFile(source, 'frames')
    const copy = await collectProject(root, source, snapshot('reel'))
    const moved = path.join(root, 'Moved')
    await fs.rename(path.dirname(copy), moved)
    const project = path.join(moved, path.basename(copy))
    const data = JSON.parse(await fs.readFile(project, 'utf8'))
    expect(data.videoPath).toBe('Hockey 01.mp4')
    expect(data.reels).toEqual([{ id: 'reel' }])
    expect(await fs.readFile(adjacentVideo(project, data.videoPath)!, 'utf8')).toBe('frames')
    expect(await fs.readFile(source, 'utf8')).toBe('frames')
  })

  it('only offers a sibling filename for missing media from another platform', () => {
    expect(adjacentVideo(file, 'D:\\Games\\one.mp4')).toBe(path.join(root, 'one.mp4'))
    expect(adjacentVideo(file, '../../outside.mp4')).toBe(path.join(root, 'outside.mp4'))
    expect(adjacentVideo(file, '..')).toBeNull()
    expect(adjacentVideo(file, 'a:stream')).toBeNull()
  })

  it('removes the unfinished folder after a copy failure', async () => {
    await expect(collectProject(root, path.join(root, 'missing.mp4'), snapshot('test'))).rejects.toThrow()
    expect(await fs.readdir(root)).toEqual([])
  })
})
