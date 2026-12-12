import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const script = fileURLToPath(import.meta.url)
const repo = path.resolve(path.dirname(script), '..')
const require = createRequire(import.meta.url)
const clipCount = 40
const takeSeconds = 600
const reelName = 'Full game validation'
const tag = 'Review group 1'
const audioMix = { game: 0.35, narration: 0.75, duck: 'off' }
const clipName = index => `Fixture clip ${String(index + 1).padStart(2, '0')}`
const milliseconds = value => Math.round(value)

const probe = (file, chapters = false) => JSON.parse(execFileSync('ffprobe', [
  '-v', 'error', '-show_format', '-show_streams', ...(chapters ? ['-show_chapters'] : []), '-of', 'json', file,
], { encoding: 'utf8' }))

async function makeFixture(videoPath, directory, media) {
  const source = media.streams.find(stream => stream.codec_type === 'video')
  assert(source, 'Source has no video stream')
  const duration = Number(media.format.duration)
  assert(duration >= takeSeconds + 12, 'Use a source with at least 10 minutes and 12 seconds of video')
  const clips = Array.from({ length: clipCount }, (_, index) => {
    const start = Math.round(4 + (duration - 12) * index / clipCount)
    return {
      id: `fixture-${index}`, name: clipName(index), start, end: start + 3,
      color: '#eab308', tags: [`Review group ${1 + index % 5}`, `Period ${1 + Math.floor(index / 14)}`],
      notes: `Benchmark marker ${index + 1}`,
    }
  })
  const annotations = clips.map((clip, index) => ({
    id: `ring-${index}`, type: 'circle', toolType: 'circle', layer: 0,
    startTime: clip.start, endTime: clip.end,
    fabricData: {
      type: 'circle', left: source.width * 0.25, top: source.height * 0.25,
      radius: Math.round(Math.min(source.width, source.height) * 0.08),
      stroke: '#ff00ff', strokeWidth: Math.round(source.height * 0.01), fill: 'transparent',
    },
  }))
  const audioPath = path.join(directory, 'synthetic-take.wav')
  execFileSync(require('ffmpeg-static'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'sine=frequency=2873:sample_rate=16000', '-t', String(takeSeconds), audioPath,
  ])
  const audio = await fs.readFile(audioPath)
  const now = new Date().toISOString()
  return {
    version: '1.8', name: reelName, createdAt: now, modifiedAt: now, videoPath, sourceDuration: duration, audioMix,
    inPoint: null, outPoint: null, clips, annotations,
    voiceClips: [{
      id: 'synthetic-piece', startTime: clips[0].start, duration: takeSeconds, frozen: false,
      mime: 'audio/wav', take: { id: 'synthetic-take', offset: 0 },
    }],
    voiceRecordings: [{ id: 'synthetic-take', mime: 'audio/wav', data: audio.toString('base64') }],
    reels: [{
      id: 'validation-reel', name: reelName, clipIds: [clips[5].id, clips[0].id, clips[10].id],
      options: { titleCards: false, cardSeconds: 1, quality: 'low', saveIndividual: false, saveEditable: false },
    }],
  }
}

function runElectron(phase, directory, build) {
  return new Promise((resolve, reject) => {
    const { ELECTRON_RUN_AS_NODE: _node, VITE_DEV_SERVER_URL: _dev, ...env } = process.env
    const requireBuild = createRequire(path.join(build, 'package.json'))
    const child = spawn(requireBuild('electron'), [script], {
      stdio: 'inherit', env: { ...env, REPLAY_VALIDATION_PHASE: phase, REPLAY_VALIDATION_DIR: directory, REPLAY_VALIDATION_BUILD: build },
    })
    const timeout = setTimeout(() => child.kill('SIGKILL'), 240_000)
    child.once('error', error => { clearTimeout(timeout); reject(error) })
    child.once('exit', (code, signal) => {
      clearTimeout(timeout)
      if (code === 0) resolve()
      else reject(new Error(`Electron validation ${phase} ended with ${signal || `exit code ${code}`}`))
    })
  })
}

const pathsFor = directory => ({
  fixture: path.join(directory, 'fixture.rsproj'),
  saved: path.join(directory, 'saved.rsproj'),
  profile: path.join(directory, 'profile'),
  exports: path.join(directory, 'exports'),
  draft: path.join(directory, 'profile', 'recovery-draft.rsproj'),
})

async function runValidation() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { build: { type: 'string', default: repo }, keep: { type: 'boolean', default: false } },
  })
  assert.equal(positionals.length, 1, 'Usage: node scripts/validate-full-game.mjs /path/to/game.mp4 [--build /path/to/build] [--keep]')
  const videoPath = await fs.realpath(positionals[0])
  const build = path.resolve(values.build)
  await fs.access(path.join(build, 'dist', 'index.html'))
  await fs.access(path.join(build, 'dist-electron', 'main.js'))
  const source = probe(videoPath)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'replay-full-game-'))
  const { fixture, profile, exports } = pathsFor(directory)
  try {
    await fs.mkdir(profile)
    await fs.mkdir(exports)
    await fs.writeFile(fixture, JSON.stringify(await makeFixture(videoPath, directory, source)))
    const video = source.streams.find(stream => stream.codec_type === 'video')
    console.log('Source:', JSON.stringify({
      seconds: Number(source.format.duration), bytes: Number(source.format.size), codec: video.codec_name,
      width: video.width, height: video.height, frameRate: video.avg_frame_rate, takeSeconds,
      system: `${os.platform()} ${os.release()} ${os.arch()}`, hardware: os.cpus()[0]?.model, ramGiB: os.totalmem() / 2 ** 30,
    }))
    await runElectron('edit', directory, build)
    await runElectron('recover', directory, build)
    verifyExports(exports)
    console.log('Passed full-game validation')
  } finally {
    if (values.keep) console.log('Validation artifacts:', directory)
    else await fs.rm(directory, { recursive: true, force: true })
  }
}

function verifyExports(folder) {
  const reel = path.join(folder, `Reel - ${reelName}.mp4`)
  const clip = path.join(folder, '01 - Fixture clip 01 [Review group 1, Period 1].mp4')
  for (const [file, seconds] of [[clip, 3], [reel, 9]]) {
    const media = probe(file, true)
    assert(Math.abs(Number(media.format.duration) - seconds) < 0.15, `Unexpected export duration for ${path.basename(file)}`)
    assert(media.streams.some(stream => stream.codec_type === 'video' && stream.codec_name === 'h264'))
    assert(media.streams.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac'))
    if (file === reel) assert.deepEqual(media.chapters.map(chapter => chapter.tags.title), [clipName(5), clipName(0), clipName(10)])
    const ffmpeg = require('ffmpeg-static')
    execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'])
    const frame = execFileSync(ffmpeg, [
      '-v', 'error', '-ss', '1', '-i', file, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-',
    ], { maxBuffer: 4 * 1024 * 1024 })
    let magentaPixels = 0
    for (let index = 0; index < frame.length; index += 3) {
      if (frame[index] > 190 && frame[index + 1] < 65 && frame[index + 2] > 190) magentaPixels += 1
    }
    assert(magentaPixels > 200, `Expected a burned-in magenta drawing in ${path.basename(file)}`)
    console.log('Verified export:', JSON.stringify({ duration: Number(media.format.duration), magentaPixels, chapterCount: media.chapters.length }))
  }
  const audio = spawnSync(require('ffmpeg-static'), [
    '-hide_banner', '-i', clip, '-vn', '-af', 'bandpass=f=2873:width_type=h:w=10,volumedetect', '-f', 'null', '-',
  ], { encoding: 'utf8' })
  assert.equal(audio.status, 0, audio.stderr)
  const level = Number(audio.stderr.match(/mean_volume: (-?[\d.]+) dB/)?.[1])
  assert(level > -35, 'Expected 2,873 Hz synthetic narration in the exported clip')
  console.log('Verified synthetic audio:', JSON.stringify({ frequencyHz: 2873, bandpassMeanDb: level }))
}

const selectorFor = name => `[aria-label=${JSON.stringify(name)}]`
const exportName = 'Export Clips'
const reelDialog = 'Highlight Reel Builder'

function editorControls(window) {
  const contents = window.webContents
  const evaluate = (fn, ...args) => contents.executeJavaScript(`(${fn})(${args.map(arg => JSON.stringify(arg)).join(',')})`)
  const until = async (label, fn, args = [], timeout = 12_000) => {
    const start = performance.now()
    while (performance.now() - start < timeout) {
      if (await evaluate(fn, ...args)) return milliseconds(performance.now() - start)
      await delay(25)
    }
    throw new Error(`Timeout waiting for ${label}`)
  }
  const select = (selector, value) => evaluate((selector, value) => {
    const el = document.querySelector(selector)
    el.value = value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }, selector, value)
  const click = selector => evaluate(selector => {
    const element = document.querySelector(selector)
    if (!element || element.disabled) throw new Error(`Control unavailable: ${selector}`)
    element.click()
  }, selector)
  const button = (label, scope = 'body') => evaluate((label, scope) => {
    const candidates = document.querySelectorAll(`${scope} button, ${scope} summary`)
    const element = Array.from(candidates).find(el => el.innerText.trim() === label && el.getClientRects().length > 0)
    if (!element || element.disabled) throw new Error(`Control unavailable: ${label}`)
    element.click()
  }, label, scope)
  const dialogScope = async label => {
    const scope = '[role="dialog"]'
    await until(label, (scope, label) => document.querySelector(scope)?.innerText.includes(label), [scope, label])
    return scope
  }
  const ready = () => until('editor', () => !!document.querySelector('header') && !!window.electronAPI)
  const rows = count => until(`${count} clip rows`, count => document.querySelectorAll('[aria-label="Clips"] > li').length === count, [count])
  const library = async count => {
    if (!await evaluate(() => document.querySelector('[aria-label="Clip library"]')?.getClientRects().length > 0)) {
      const label = `Clips ${count}`
      await until(label, label => [...document.querySelectorAll('header button')].some(el => el.innerText.trim() === label), [label])
      await button(label, 'header')
    }
    await rows(count)
  }
  const seek = (name, expected) => evaluate((selector, expected) => new Promise((resolve, reject) => {
    const player = document.querySelector('video')
    const start = performance.now()
    const timeout = setTimeout(() => reject(new Error(`Video seek did not land near ${expected}`)), 8000)
    player.addEventListener('seeked', () => {
      clearTimeout(timeout)
      if (Math.abs(player.currentTime - expected) > 0.1) reject(new Error(`Unexpected seek target: ${player.currentTime}`))
      else resolve(performance.now() - start)
    }, { once: true })
    document.querySelector(selector).click()
  }), selectorFor(`Jump to start of ${name}`), expected)
  const draw = async () => {
    await click('[title^="Arrow ("]')
    const [left, top, width, height] = await evaluate(() => {
      const rect = document.querySelector('.upper-canvas').getBoundingClientRect()
      return [rect.left, rect.top, rect.width, rect.height]
    })
    assert(width > 0 && height > 0)
    for (const [type, position] of [['mouseMove', 0], ['mouseDown', 0], ['mouseMove', 0.5], ['mouseMove', 1], ['mouseUp', 1]]) {
      contents.sendInputEvent({
        type, x: Math.round(left + width * (0.25 + 0.3 * position)), y: Math.round(top + height * (0.25 + 0.3 * position)),
        button: 'left', clickCount: 1, modifiers: type === 'mouseMove' && position > 0 ? ['leftButtonDown'] : [],
      })
      await delay(25)
    }
  }
  return { evaluate, until, select, click, button, dialogScope, ready, rows, library, seek, draw }
}

function memorySampler(app) {
  let peak = 0
  const sample = () => {
    if (process.platform === 'win32') return null
    const pids = app.getAppMetrics().map(metric => metric.pid)
    const output = execFileSync('ps', ['-o', 'rss=', '-p', pids.join(',')], { encoding: 'utf8' })
    const rss = Math.round(output.trim().split(/\s+/).map(Number).reduce((total, value) => total + value, 0) / 1024)
    peak = Math.max(peak, rss)
    return rss
  }
  const timer = setInterval(sample, 250)
  return { sample, peak: () => peak || null, stop: () => clearInterval(timer) }
}

async function validateEdit(ui, files, fixture, memory) {
  await ui.ready()
  const initialRssMiB = memory.sample()
  await ui.evaluate(() => {
    const started = performance.now()
    window.validationWaveformReady = new Promise(resolve => {
      const timer = setInterval(() => {
        const canvas = document.querySelector('[aria-label="Annotation timeline"] > canvas')
        const centerLine = canvas?.getContext('2d').getImageData(0, Math.floor(canvas.height / 2), canvas.width, 1).data
        if (centerLine?.some((channel, index) => index % 4 === 3 && channel > 0)) {
          clearInterval(timer)
          resolve(performance.now() - started)
        } else if (performance.now() - started > 30_000) {
          clearInterval(timer)
          resolve(null)
        }
      }, 50)
    })
  })
  const start = performance.now()
  await ui.click('[title^="Load Project"]')
  await ui.until('video and canvas', () => document.querySelector('video')?.readyState >= 2 && !!document.querySelector('.upper-canvas'))
  await ui.library(clipCount)
  const openProjectMs = milliseconds(performance.now() - start)
  const firstThumbnailWaitMs = await ui.until('clip thumbnail', () => document.querySelector('[aria-label="Clips"] img')?.naturalWidth > 0)
  await ui.button('Filter by tag', '[aria-label="Clip library"]')
  const filterStart = performance.now()
  await ui.button(tag, '[aria-label="Clip library"] details')
  await ui.rows(8)
  const filterMs = milliseconds(performance.now() - filterStart)
  await ui.button('Clear filters', '[aria-label="Clip library"]')
  await ui.rows(clipCount)
  const samples = []
  for (const index of [2, 19, 37, 8, 25, 15, 34, 6, 30, 12, 39, 1]) {
    await ui.evaluate(selector => document.querySelector(selector).scrollIntoView({ block: 'nearest' }), selectorFor(`Jump to start of ${clipName(index)}`))
    samples.push(await ui.seek(clipName(index), fixture.clips[index].start))
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const populatedRssMiB = memory.sample()
  await ui.draw()
  const draftStart = performance.now()
  await ui.click('[title^="Mark moment"]')
  await ui.rows(clipCount + 1)
  await ui.until('saved recovery draft', label => !!document.querySelector(label), [selectorFor('Recovery draft saved')])
  const draftMs = milliseconds(performance.now() - draftStart)
  const draft = await readProject(files.draft)
  assertRoundTrip(draft, fixture)
  const waveform = await ui.evaluate(() => window.validationWaveformReady)
  assert(waveform > 0, 'Expected a visible source waveform within 30 seconds')
  console.log('Editor:', JSON.stringify({
    clips: draft.clips.length, drawings: draft.annotations.length, distinctFixtureTags: 8,
    openProjectMs, firstThumbnailWaitMs, filterMs, waveformMs: milliseconds(waveform), seekSamplesMs: samples.map(milliseconds),
    medianSeekMs: milliseconds((sorted[5] + sorted[6]) / 2), p95SeekMs: milliseconds(sorted[11]),
    draftMs, draftMiB: Number(((await fs.stat(files.draft)).size / 2 ** 20).toFixed(1)),
    initialRssMiB, populatedRssMiB, peakRssMiB: memory.peak(),
  }))
}

const readProject = async file => JSON.parse(await fs.readFile(file, 'utf8'))

function assertRoundTrip(project, fixture) {
  assert.equal(project.videoPath, fixture.videoPath)
  assert(Math.abs(project.sourceDuration - fixture.sourceDuration) < 0.1, 'Expected saved source duration')
  assert.deepEqual(project.audioMix, fixture.audioMix)
  assert.deepEqual(project.clips.slice(0, clipCount), fixture.clips)
  assert.equal(project.clips.length, clipCount + 1)
  for (const [index, drawing] of fixture.annotations.entries()) {
    const restored = project.annotations[index]
    assert.equal(restored.id, drawing.id)
    assert.equal(restored.startTime, drawing.startTime)
    assert.equal(restored.endTime, drawing.endTime)
    for (const [key, value] of Object.entries(drawing.fabricData)) assert.equal(restored.fabricData[key], value)
  }
  assert.deepEqual(project.annotations.slice(clipCount).map(({ toolType }) => toolType), ['arrow', 'freeze'])
  assert.deepEqual(project.voiceClips, fixture.voiceClips)
  assert.deepEqual(project.voiceRecordings, fixture.voiceRecordings)
  assert.deepEqual(project.reels, fixture.reels)
}

async function assertOpenSourceAndMix(ui, fixture) {
  await ui.until('source and audio mix restored', (path, duration, mix) => {
    const video = document.querySelector('video')
    const duck = document.querySelector('[aria-label="Game sound under voice"]')
    return video?.getAttribute('src') === 'local-video://video/' + encodeURIComponent(path)
      && Math.abs(video.duration - duration) < 0.1
      && Math.abs(video.volume - mix.game) < 0.01
      && duck?.value === mix.duck
  }, [fixture.videoPath, fixture.sourceDuration, fixture.audioMix])
}

async function validateRecovery(ui, files, fixture, memory) {
  await ui.ready()
  await ui.dialogScope('Recover your last session?')
  const restoreStart = performance.now()
  await ui.button('Recover project')
  await ui.library(clipCount + 1)
  await assertOpenSourceAndMix(ui, fixture)
  const restoreMs = milliseconds(performance.now() - restoreStart)
  const saveStart = performance.now()
  await ui.click('[title^="Save Project"]')
  await ui.until('clean saved project', () => !!document.querySelector('[title="Save Project (Ctrl+S)"]'))
  const saveMs = milliseconds(performance.now() - saveStart)
  assertRoundTrip(await readProject(files.saved), fixture)
  await assert.rejects(fs.access(files.draft), { code: 'ENOENT' })
  await ui.evaluate(() => { window.validationVideo = document.querySelector('video') })
  const reopenStart = performance.now()
  await ui.click('[title^="Load Project"]')
  await ui.until('reopened video', () => {
    const video = document.querySelector('video')
    return video?.readyState >= 2 && video !== window.validationVideo
  })
  await ui.evaluate(() => { delete window.validationVideo })
  await ui.library(clipCount + 1)
  await assertOpenSourceAndMix(ui, fixture)
  const reopenMs = milliseconds(performance.now() - reopenStart)
  console.log('Recovery:', JSON.stringify({ restoreMs, saveMs, reopenMs, rssMiB: memory.sample() }))

  await ui.click(selectorFor('Export clips'))
  const exportScope = await ui.dialogScope(exportName)
  await ui.button('Select none', exportScope)
  await ui.click(selectorFor(`Include ${clipName(0)} in export`))
  await ui.select('#export-clips-quality', 'low')
  const burnIn = '#export-clips-burn-in'
  if (!await ui.evaluate(selector => document.querySelector(selector).checked, burnIn)) await ui.click(burnIn)
  await ui.until('clip export ready', scope => [...document.querySelectorAll(`${scope} button`)].some(el => el.innerText === 'Export 1 clip' && !el.disabled), [exportScope])
  const exportStart = performance.now()
  await ui.button('Export 1 clip', exportScope)
  await ui.until('clip exported', scope => document.querySelector(scope).innerText.includes('Exported 1 of 1 clip'), [exportScope], 90_000)
  const clipExportMs = milliseconds(performance.now() - exportStart)
  // Close via the text button (the modal also has an icon-only close control).
  await ui.button('Close', exportScope)

  await ui.click(selectorFor('Reel builder'))
  const reelScope = await ui.dialogScope(reelDialog)
  await ui.select('#reel-picker', 'validation-reel')
  await ui.until('reel export ready', scope => [...document.querySelectorAll(`${scope} button`)].some(el => el.innerText === 'Export MP4' && !el.disabled), [reelScope])
  const reelStart = performance.now()
  await ui.button('Export MP4', reelScope)
  await ui.until('reel exported', (scope, name) => document.querySelector(scope).innerText.includes(`Saved Reel - ${name}.mp4`), [reelScope, reelName], 120_000)
  console.log('Export:', JSON.stringify({ clipExportMs, reelExportMs: milliseconds(performance.now() - reelStart), peakRssMiB: memory.peak() }))
}

async function runElectronPhase() {
  const { app, dialog } = require('electron')
  const { REPLAY_VALIDATION_PHASE: phase, REPLAY_VALIDATION_BUILD: build, REPLAY_VALIDATION_DIR: directory } = process.env
  const files = pathsFor(directory)
  app.setPath('userData', files.profile)
  app.setPath('downloads', files.exports)
  process.env.REPLAY_E2E_EXPORT_DIR = files.exports
  // Replace the native picker responses using only paths inside the temporary workspace.
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [phase === 'edit' ? files.fixture : files.saved] })
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: files.saved })
  app.once('browser-window-created', (_event, window) => {
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    window.webContents.on('console-message', details => {
      if (details.level === 'error') console.error('Renderer:', details.message)
    })
    window.webContents.once('render-process-gone', (_event, details) => {
      console.error('Renderer stopped:', details.reason)
      app.exit(1)
    })
    window.webContents.once('did-finish-load', async () => {
      window.show()
      window.focus()
      const memory = memorySampler(app)
      try {
        const fixture = await readProject(files.fixture)
        const ui = editorControls(window)
        if (phase === 'edit') await validateEdit(ui, files, fixture, memory)
        else await validateRecovery(ui, files, fixture, memory)
        // Exit immediately so the last completed local draft survives the edit run.
        app.exit(0)
      } catch (error) {
        console.error(error)
        console.error('Visible editor:', await window.webContents.executeJavaScript('document.body.innerText.slice(-1200)'))
        app.exit(1)
      } finally {
        memory.stop()
      }
    })
  })
  console.log(`Electron ${process.versions.electron} (${phase})`)
  await import(pathToFileURL(path.join(build, 'dist-electron', 'main.js')).href)
}

try {
  if (process.versions.electron) await runElectronPhase()
  else await runValidation()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
