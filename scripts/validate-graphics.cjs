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
  '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=1280x720:r=30:d=4',
  '-f', 'lavfi', '-i', 'sine=frequency=800:duration=4', '-c:v', 'libx264',
  '-preset', 'ultrafast', '-c:a', 'aac', video,
])
fs.writeFileSync(file, JSON.stringify({
  version: '1.8', name: 'Test', videoPath: 'missing-folder/source.mp4',
  annotations: [], sourceDuration: 4, audioMix: mix,
  clips: [{ id: 'clip', name: 'Test clip', start: 0.5, end: 3, tags: [], color: '#008800' }],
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
    for (let i = 0; i < 600; i++) {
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

  await click('[aria-label="Graphics"]')
  await until(() => !!document.querySelector('[aria-label="Team name"]'))
  const setInput = (selector, text) => run((s, value) => {
    const input = document.querySelector(s)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, selector, text)
  await setInput('[aria-label="Team name"]', 'Home')
  await run(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ff22ff'
    ctx.fillRect(0, 0, 64, 64)
    const files = new DataTransfer()
    files.items.add(new File([await new Promise(resolve => canvas.toBlob(resolve))], 'logo.png', { type: 'image/png' }))
    const input = document.querySelector('[aria-label="Choose team logo"]')
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(() => !!document.querySelector('img[alt="Team logo"]'))
  await button('Save kit')
  await button('Apply look')
  await button('Titles')
  await button('Lower third')
  await setInput('form[aria-label="Add graphic"] input', 'Open the lane')
  await button('Add at playhead')
  await until(() => document.body.innerText.includes('New graphic'))
  await button('New graphic')
  await button('Logo')
  await button('Add at playhead')
  await until(() => document.body.innerText.includes('Replace logo'))
  await button('Edit')
  await setInput('[aria-label="Graphic opacity"]', '0.8')
  await run(() => { document.querySelector('video').currentTime = 0.9 })
  await until(() => !document.querySelector('video').seeking)
  assert.equal(await run(() => document.querySelector('[aria-label="Graphic opacity"]').value), '0.8')
  await button('Look')
  await run(() => [...document.querySelectorAll('button')].find(el => el.innerText.startsWith('Coaching')).click())
  await button('Apply look')
  action('Save Project')
  await until(() => document.body.innerText.includes('Project saved'))
  const saved = JSON.parse(fs.readFileSync(file))
  assert.equal(saved.graphics.style, 'coaching')
  assert.equal(saved.graphics.team, 'Home')
  assert(saved.graphics.logo.startsWith('data:image/png'))
  assert.equal(saved.annotations.length, 2)
  assert.equal(saved.annotations.find(item => item.toolType === 'logo').baseOpacity, 0.8)
  await run(() => { window.previousVideo = document.querySelector('video') })
  action('Load Project')
  await until(() => document.querySelector('video') !== window.previousVideo && document.querySelector('video')?.readyState >= 2)
  if (!await run(() => document.querySelector('[aria-label="Export clips"]')?.getClientRects().length)) await click('header [aria-label="Clips"]')
  await click('[aria-label="Export clips"]')
  await until(() => !!document.querySelector('#export-clips-burn-in'))
  if (!await run(() => document.querySelector('#export-clips-burn-in').checked)) await click('#export-clips-burn-in')
  await until(() => [...document.querySelectorAll('button')].some(b => b.innerText === 'Export 1 clip' && !b.disabled))
  await button('Export 1 clip')
  await until(() => document.body.innerText.includes('Exported 1 of 1 clip'))
  const clip = fs.readdirSync(root).find(name => name.endsWith('.mp4') && name !== 'source.mp4' && !name.endsWith('.clean.mp4'))
  const pixels = execFileSync(require('ffmpeg-static'), ['-loglevel', 'error', '-ss', '0.6', '-i', path.join(root, clip), '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 12e6 })
  let magenta = 0, white = 0
  for (let i = 0; i < pixels.length; i += 3) {
    if (pixels[i] > 180 && pixels[i+1] < 90 && pixels[i+2] > 180) magenta++
    if (Math.min(pixels[i], pixels[i+1], pixels[i+2]) > 195) white++
  }
  assert(magenta > 100 && white > 25, JSON.stringify({ magenta, white }))
  console.log('Passed team kit, logo, lower third, restyle, save, reopen and MP4 pixel checks', { magenta, white })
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
