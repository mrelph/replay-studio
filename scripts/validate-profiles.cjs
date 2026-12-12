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
  await button('Library')
  await until(() => !!document.querySelector('[aria-label="Team profiles"]'))
  await button('New team')
  await input('[aria-label="Team details"] input', 'Home team')
  await input('[aria-label="Team details"] input:nth-of-type(1)[maxlength="80"]', '2026–27')
  await run(() => {
    const el = [...document.querySelectorAll('label')].find(l => l.innerText.trim() === 'Opponent').querySelector('input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'Visitors')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await button('Apply team details')
  await button('Roster')
  await button('Add player')
  await input('[aria-label="Roster"] input[maxlength="120"]', 'Avery')
  await input('[aria-label="Roster"] input[maxlength="3"]', '7')
  await input('[aria-label="Roster"] input[maxlength="32"]', 'Wing')
  await button('Save player')
  await run(() => document.querySelector('[title="#7 Avery"]').closest('button').click())
  await input('[aria-label="Roster"] input[maxlength="3"]', '17')
  await input('[aria-label="Roster"] input[maxlength="32"]', 'Center')
  await button('Save player')
  await until(() => document.querySelector('[title="#17 Avery"]')?.closest('li').innerText.includes('Center'))
  await button('Save to library')
  await click('[aria-label="Inspectors"] [aria-label="Graphics"]')
  await button('Titles')
  await input('[aria-label="Add graphic"] select', 'starter-matchup')
  const readTitle = () => run(() => [...document.querySelectorAll('[aria-label="Add graphic"] input')].map(el => el.value))
  assert.deepEqual(await readTitle(), ['Home team vs. Visitors', '2026–27'])
  await button('Player nameplate')
  await run(() => {
      const el = document.querySelectorAll('[aria-label="Add graphic"] select')[1]
      el.value = '#7 Avery'
      el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  assert.deepEqual(await readTitle(), ['Avery', '17', 'Center'])
  await button('Save as template')
  await input('[aria-label="Add graphic"] input[maxlength="56"]', 'Home player')
  await button('Save')
  await until(() => !!document.querySelector('optgroup[label="Team templates"] option'))
  await button('Teams & games')
  await button('Update library copy')
  await button('Roster')
  await button('Add player')
  await input('[aria-label="Roster"] input[maxlength="120"]', 'Pending draft')
  await button('New team')
  await until(() => document.querySelector('[aria-label="Team details"] input').value === 'New team')
  await button('Roster')
  assert.equal(await run(() => document.querySelector('[aria-label="Roster"]').innerText.includes('Avery') || !!document.querySelector('[aria-label="Roster"] input[maxlength="120"]')), false)
  await click('[aria-label="Inspectors"] [aria-label="Graphics"]')
  await button('Titles')
  assert.equal(await run(() => document.querySelector('optgroup[label="Team templates"]')), null)
  await button('Teams & games')
  await run(() => {
    const el = document.querySelector('[aria-label="Use a saved team profile"]')
    el.value = el.options[1].value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await button('Switch profile')
  await button('Roster')
  await until(() => !!document.querySelector('[title="#17 Avery"]'))
  await click('[aria-label="Inspectors"] [aria-label="Graphics"]')
  await button('Titles')
  await until(() => document.querySelector('optgroup[label="Team templates"] option')?.innerText === 'Home player')
  console.log('Passed new profile creation, player add/rename/position, matchup and roster-backed title templates, saved team reuse, and isolated pending drafts')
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
