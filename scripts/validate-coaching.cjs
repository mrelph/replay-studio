// Run with Electron after a production build. All inputs and outputs are temporary.
const { app, dialog, Menu } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-studio-check-')))
const video = path.join(root, 'source.mp4')
const file = path.join(root, 'Game.rsproj')
const mix = { game: 0.26, narration: 0.85, duck: 'low' }
app.setPath('userData', root)
app.setPath('downloads', root)
execFileSync(require('ffmpeg-static'), [
  '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4',
  '-f', 'lavfi', '-i', 'sine=frequency=800:duration=4', '-c:v', 'libx264',
  '-preset', 'ultrafast', '-c:a', 'aac', video,
])
fs.writeFileSync(file, JSON.stringify({
  version: '1.9', name: 'Test', videoPath: 'missing-folder/source.mp4',
  annotations: [], sourceDuration: 4, audioMix: mix,
  teamProfile: {
    id: 'team', name: 'Hawks', season: '2026', opponent: 'Foxes',
    graphics: { style: 'coaching', team: 'Hawks', primary: '#00cc99', accent: '#ffaa22', logo: '' },
    roster: [{ number: '14', name: 'Taylor', position: 'C' }, { number: '9', name: 'River', position: 'D' }],
  },
  clips: [
    { id: 'one', name: 'First pass', start: 0, end: 1, notes: 'Under pressure', tags: ['#14 Taylor', 'Positive'], color: '#00bb88' },
    { id: 'two', name: 'Breakout', start: 1, end: 2, tags: ['#14 Taylor', 'Turnover', 'Improvement'], color: '#ffaa11' },
    { id: 'three', name: 'Recovery', start: 2, end: 3.5, tags: ['#9 River', 'Turnover', 'Teaching'], color: '#2588dd' },
  ],
}))

dialog.showOpenDialog = async (_, options) => ({
  canceled: false, filePaths: [options.properties.includes('openDirectory') ? root : file],
})
dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })


async function check(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript(
    '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')',
  )
  async function until(predicate) {
    for (let i = 0; i < 250; i++) {
      if (await run(predicate)) return
      await delay(100)
    }
    throw Error('Timed out waiting for ' + predicate.toString())
  }
  const action = label => Menu.getApplicationMenu().items.find(x => x.label === 'File')
    .submenu.items.find(x => x.label.startsWith(label)).click()
  const click = selector => run(s => document.querySelector(s).click(), selector)
  const button = name => run(label => Array.from(document.querySelectorAll('button'))
    .find(b => b.innerText.trim() === label).click(), name)
  await until(() => !!document.querySelector('header'))
  action('Load Project')
  await until(() => document.body.innerText.includes('Video relinked'))
  await until(() => document.querySelector('video')?.readyState >= 2)

  const input = (selector, value) => run((s, v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v)
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  }, selector, value)
  const inspect = async name => {
    await delay(260)
    const overflow = await run(() => [...document.querySelectorAll('header, header > div, .workspace-inspector, .editor-inspector, [role="dialog"]')]
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el => el.getAttribute('aria-label') || el.className))
    assert.deepEqual(overflow, [], name + ' overflow ' + overflow)
  }
  await inspect('review')
  const handle = '[aria-label="Resize inspector"]'
  await run(s => document.querySelector(s).focus(), handle)
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Left' })
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Left' })
  await until(() => document.querySelector('[aria-label="Resize inspector"]').ariaValueNow === '366')
  await input('[aria-label="Search clips"]', 'pressure')
  await until(() => document.querySelectorAll('[data-review-clip]').length === 1)
  await input('[aria-label="Search clips"]', '')
  await click('[aria-label="Clip library"] details summary')
  await input('[aria-label="Tag match mode"]', 'all')
  await click('details button[title="Turnover"]')
  await click('details button[title="Improvement"]')
  await until(() => document.querySelectorAll('[data-review-clip]').length === 1)
  await click('[aria-label="Save smart collection"]')
  await input('[aria-label="Collection name"]', 'Work on exits')
  await button('Save')
  await click('[aria-label="Thumbnail grid"]')
  await inspect('grid')
  await button('Teach')
  await inspect('teach')
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] })
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers: ['control'] })
  await until(() => !!document.querySelector('[aria-label="Search commands"]'))
  await input('[aria-label="Search commands"]', 'player ring')
  await click('[aria-label="Favorite Player Ring"]')
  await click('#action-0')
  await until(() => document.querySelector('[aria-label="Favorites"] [aria-label="Player Ring"]')?.ariaPressed === 'true')
  await button('Review')
  assert.equal(await run(s => document.querySelector(s).ariaValueNow, handle), '366')
  await button('Library')
  await inspect('library')
  await input('[aria-label="Team details"] input', 'Hawks U16')
  await button('Apply team details')
  await button('Lines')
  await button('Add line')
  await input('[aria-label="Forward lines"] select', '#14 Taylor')
  await button('Add pair')
  await input('[aria-label="Defensive pairs"] select', '#9 River')
  await button('Save to library')
  await button('Games & projects')
  await until(() => document.body.innerText.includes('Recent videos'))
  await button('Produce')
  await inspect('produce')
  win.setContentSize(800, 600)
  await inspect('compact')
  assert(await run(() => document.querySelector('.transport-row').clientHeight < 90))
  await click('[aria-label="Production inspector"] [aria-label="Player feedback"]')
  await until(() => document.querySelectorAll('[aria-label^="Export feedback for"]').length === 2)
  await inspect('feedback')
  await input('[role="dialog"] textarea', 'Scan before the pass')
  await input('[role="dialog"] label:last-child textarea', 'Protect the inside lane')
  await run(() => [...document.querySelectorAll('label')].find(el => el.innerText.includes('PDF with comments')).querySelector('input').click())
  await until(() => [...document.querySelectorAll('button')].some(el => el.innerText === 'Export feedback' && !el.disabled))
  await button('Export feedback')
  await until(() => document.body.innerText.includes('2 of 2 player packages saved'))
  const outputs = fs.readdirSync(root, { recursive: true }).filter(f => /\.(mp4|pdf)$/i.test(f) && f !== 'source.mp4')
  assert.equal(outputs.filter(f => f.endsWith('.mp4')).length, 2)
  assert.equal(outputs.filter(f => f.endsWith('.pdf')).length, 2)
  for (const f of outputs) {
    const target = path.join(root, f)
    assert(fs.statSync(target).size > 10000, f)
    if (f.endsWith('.mp4')) execFileSync(require('ffmpeg-static'), ['-v','error','-i', target,'-f','null','-'])
    else assert.equal(fs.readFileSync(target).subarray(0, 5).toString(), '%PDF-')
  }
  await button('Close')
  action('Save Project')
  await until(() => document.body.innerText.includes('Project saved'))
  const saved = JSON.parse(fs.readFileSync(file))
  assert.equal(saved.teamProfile.name, 'Hawks U16')
  assert.equal(saved.teamProfile.forwardLines[0].players[0], '#14 Taylor')
  assert.equal(saved.teamProfile.defensivePairs[0].players[0], '#9 River')
  assert.equal(saved.smartCollections[0].filter.match, 'all')
  assert.equal(saved.playerFeedback[0].comments, 'Scan before the pass')
  assert.equal(saved.playerFeedback[0].objectives, 'Protect the inside lane')
  assert.equal(saved.playerFeedback[0].teamProfileId, 'team')
  await run(() => { window.previousVideo = document.querySelector('video') })
  action('Load Project')
  await until(() => document.querySelector('video') !== window.previousVideo && document.querySelector('video')?.readyState >= 2)
  await button('Review')
  await until(() => document.querySelector('[aria-label="Smart collections"]')?.innerText.includes('Work on exits'))
  await button('Produce')
  await click('[aria-label="Production inspector"] [aria-label="Player feedback"]')
  await until(() => document.querySelector('[role="dialog"] textarea')?.value === 'Scan before the pass')
  console.log('Passed workspace layouts, palette, tool pinning, profiles, collections, 2 MP4s and 2 PDFs, project save and reopen')
}

app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await check(win)
      app.exit(0)
    } catch (error) {
      console.error(error, await win.webContents.executeJavaScript('document.body.innerText.slice(-900)'))
      app.exit(1)
    }
  })
})
app.once('quit', () => {
  try { fs.rmSync(root, { recursive: true, force: true }) }
  catch { console.warn('Temporary profile still in use', root) }
})
void import(pathToFileURL(path.join(__dirname, '../dist-electron/main.js')).href)
