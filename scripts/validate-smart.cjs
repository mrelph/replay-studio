// Run with Electron after a production build. All media and project files are temporary.
const { app, dialog, Menu } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-smart-check-')))
const video = path.join(root, 'source.mp4')
const project = path.join(root, 'Smart Library.rsproj')
app.setPath('userData', root)
app.commandLine.appendSwitch('mute-audio')
execFileSync(require('ffmpeg-static'), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video])
const clips = [
  { id: 'first', name: 'First', start: 3.1, end: 3.6, tags: ['Positive', 'Teaching'], notes: 'Look at spacing', color: '#008800' },
  { id: 'second', name: 'Second', start: 0.3, end: 0.8, tags: ['Positive', 'Teaching'], notes: 'Add skating speed', color: '#008800' },
  { id: 'third', name: 'Third', start: 1.4, end: 1.9, tags: ['Teaching'], notes: 'Look at spacing', color: '#008800' },
]
fs.writeFileSync(project, JSON.stringify({ version: '1.8', name: 'Smart Library', videoPath: video, annotations: [], sourceDuration: 5, inPoint: 0, outPoint: 1.1, clips }))
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] })
dialog.showSaveDialog = async () => ({ canceled: false, filePath: project })

async function check(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const click = selector => run(s => document.querySelector(s).click(), selector)
  const textButton = (label, scope = 'body') => run((l,s) => [...document.querySelectorAll(s + ' button, ' + s + ' summary')].find(b => b.innerText.trim() === l && b.getClientRects().length).click(), label, scope)
  const menu = label => Menu.getApplicationMenu().items.find(x => x.label === 'File').submenu.items.find(x => x.label.startsWith(label)).click()
  const setValue = (selector, value) => run((s,v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype,'value').set.call(el, v)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', {bubbles:true}))
  }, selector, value)
  async function until(label, predicate) {
    for (let i = 0; i < 120; i++) {
      if (await run(predicate)) return
      await delay(50)
    }
    throw new Error('Timed out: ' + label)
  }
  const key = key => run(key => {
    const list = document.querySelector('ul[aria-label="Clips"]')
    const focused = list.contains(document.activeElement) ? document.activeElement : list
    focused.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  }, key)
  const clipCount = () => run(() => document.querySelectorAll('ul[aria-label="Clips"] > li').length)
  await until('header', () => !!document.querySelector('header'))
  menu('Load Project')
  await until('source', () => document.querySelector('video')?.readyState >= 2)
  if (!await run(() => document.querySelector('section[aria-label="Clip library"]')?.getClientRects().length)) await textButton('Clips 3', 'header')
  await until('thumbnail', () => document.querySelector('ul[aria-label="Clips"] img')?.naturalWidth > 0)
  assert.equal(await clipCount(), 3)
  await textButton('Filter by tag', '[aria-label="Clip library"]')
  await click('details [title="Positive"]')
  await click('details [title="Teaching"]')
  assert.equal(await clipCount(), 3)
  await setValue('[aria-label="Tag match mode"]', 'all')
  assert.equal(await clipCount(), 2)
  await click('[aria-label="Save smart collection"]')
  await setValue('[aria-label="Collection name"]', 'Two clips')
  await click('[aria-label="Clip library"] form button[type="submit"]')
  await until('saved collection selection', () => document.querySelector('[aria-label="Smart collections"]').value.startsWith('collection:'))
  menu('Save Project')
  await until('saved project', () => document.body.innerText.includes('Project saved'))
  const saved = JSON.parse(fs.readFileSync(project, 'utf8'))
  assert.deepEqual(saved.smartCollections?.map(({ name, filter }) => [name, filter]), [['Two clips', { query: '', tags: ['positive', 'teaching'], match: 'all' }]])

  menu('Load Project')
  await until('collection restored', () => {
    const collections = document.querySelector('[aria-label="Smart collections"]')
    return collections?.value === '' && [...collections.options].some(option => option.text === 'Two clips')
  })
  await setValue('[aria-label="Smart collections"]', `collection:${saved.smartCollections[0].id}`)
  assert.equal(await clipCount(), 2)

  await key('ArrowDown')
  await until('first clip cued beyond Out', () => {
    const video = document.querySelector('video')
    return video.paused && !video.seeking && Math.abs(video.currentTime - 3.1) < 0.05
  })
  await key('ArrowDown')
  await until('second clip cued', () => {
    const video = document.querySelector('video')
    return video.paused && !video.seeking && Math.abs(video.currentTime - 0.3) < 0.05
  })
  await key('Enter')
  await until('keyboard started clip', () => !document.querySelector('video').paused)
  await key('Escape')
  await until('keyboard stopped review', () => document.querySelector('video').paused)
  await run(() => {
    const v = document.querySelector('video')
    window.playbackVisits = []
    v.addEventListener('seeked', () => window.playbackVisits.push(v.currentTime))
  })
  await textButton('Play filtered clips', '[aria-label="Clip library"]')
  await until('started first clip outside Out', () => !document.querySelector('video').paused && document.querySelector('video').currentTime > 3.1)
  await until('review completed', () => document.querySelector('video').paused && document.querySelector('video').currentTime >= 0.78 && document.querySelector('video').currentTime < 0.95)
  const visits = await run(() => window.playbackVisits)
  assert(visits.some(t => Math.abs(t - 3.1) < 0.06), JSON.stringify(visits))
  assert(visits.some(t => Math.abs(t - 0.3) < 0.06), JSON.stringify(visits))
  assert(!visits.some(t => Math.abs(t - 1.4) < 0.06), JSON.stringify(visits))
  await click('[aria-label="Thumbnail grid"]')
  assert(await run(() => getComputedStyle(document.querySelector('ul[aria-label="Clips"]')).display === 'grid'))
  await click('[aria-label="Export clips"]')
  await until('clip export dialog', () => !!document.querySelector('[aria-label="Include First in export"]'))
  assert.deepEqual(await run(() => [...document.querySelectorAll('[aria-label$="in export"]')].map(x => [x.getAttribute('aria-label'),x.checked])), [['Include First in export',true],['Include Second in export',true],['Include Third in export',false]])
  await textButton('Close', '[role="dialog"]')
  await click('[aria-label="Reel builder"]')
  await until('reel builder', () => !!document.querySelector('[aria-label="Clips in reel order"]'))
  assert.equal(await run(() => document.querySelector('#reel-name').value), 'Two clips')
  assert.deepEqual(await run(() => [...document.querySelectorAll('[aria-label="Clips in reel order"] button[aria-label^="Preview "]')].map(x => x.getAttribute('aria-label'))), ['Preview First','Preview Second'])
  await textButton('Close', '[role="dialog"]')

  await click('button[aria-label="Bulk edit clips"]')
  await click('form[aria-label="Bulk edit clips"] input[type="checkbox"]')
  await setValue('[aria-label="Bulk tag"]', 'Improvement')
  await textButton('Apply', 'form[aria-label="Bulk edit clips"]')
  await setValue('[aria-label="Smart collections"]', '')
  assert.deepEqual(await run(() => [...document.querySelectorAll('ul[aria-label="Clips"] > li')].map(row => !!row.querySelector('button[aria-label="Remove tag Improvement"], span[title="Improvement"]'))), [true, true, false])
  await setValue('[aria-label="Search clips"]', 'spacing')
  assert.deepEqual(await run(() => [...document.querySelectorAll('ul[aria-label="Clips"] > li')].map(row => row.dataset.reviewClip)), ['first', 'third'])
  console.log('Passed thumbnails, AND/OR filters, saved collection reload, keyboard and continuous review, grid, exact export selections, bulk tagging, and note search')
}

app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try { await check(win); app.exit(0) }
    catch (error) {
      console.error(error, await win.webContents.executeJavaScript('document.body.innerText.slice(-1100)'))
      app.exit(1)
    }
  })
})
app.once('quit', () => { try { fs.rmSync(root, { recursive: true, force: true }) } catch {} })
void import(pathToFileURL(path.join(__dirname, '../dist-electron/main.js')).href)
