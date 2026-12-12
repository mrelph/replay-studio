// Run with Electron after a production build. All inputs and outputs are temporary.
const { app, dialog, Menu, shell, systemPreferences } = require('electron')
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
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
app.commandLine.appendSwitch('mute-audio')
// The synthetic stream below never opens a physical microphone.
if (process.platform === 'darwin') systemPreferences.askForMediaAccess = async () => true
execFileSync(require('ffmpeg-static'), [
  '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4',
  '-f', 'lavfi', '-i', 'sine=frequency=800:duration=4', '-c:v', 'libx264',
  '-preset', 'ultrafast', '-c:a', 'aac', video,
])
fs.writeFileSync(file, JSON.stringify({
  version: '1.8', name: 'Test', videoPath: 'missing-folder/source.mp4',
  annotations: [], sourceDuration: 4, audioMix: mix,
  clips: [{ id: 'clip', name: 'Test clip', start: 0.5, end: 3, tags: [], color: '#008800' }],
}))

let collected
dialog.showOpenDialog = async (_, options) => ({
  canceled: false, filePaths: [options.properties.includes('openDirectory') ? root : file],
})
dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
shell.showItemInFolder = target => { collected = target }

async function check(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript(
    '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')',
  )
  async function until(predicate) {
    for (let i = 0; i < 150; i++) {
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
  const input = (name, value) => run((key, next) => {
    const el = document.querySelector('[name=narration-' + key + ']')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(next))
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, name, value)

  await until(() => !!document.querySelector('header'))
  action('Load Project')
  await until(() => document.body.innerText.includes('Video relinked'))
  await until(() => document.querySelector('video')?.readyState >= 2)
  await run(() => { document.querySelector('video').currentTime = 1.2 })
  await until(() => !document.querySelector('video').seeking)
  await button('Create proxy')
  await until(() => document.body.innerText.includes('Use proxy'))
  await button('Use proxy')
  await until(() => document.querySelector('video').videoWidth === 960 && !document.querySelector('video').seeking)
  assert(Math.abs(await run(() => document.querySelector('video').currentTime) - 1.2) < 0.06)
  action('Save Project')
  await until(() => document.body.innerText.includes('Project saved'))
  const saved = JSON.parse(fs.readFileSync(file))
  assert.equal(saved.videoPath, video)
  assert.deepEqual(saved.audioMix, mix)
  assert.equal(saved.clips.length, 1)
  await button('Use original')
  await until(() => document.querySelector('video').videoWidth === 1280)
  await run(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      const source = ctx.createOscillator()
      const target = ctx.createMediaStreamDestination()
      source.connect(target)
      source.start()
      await ctx.resume()
      return target.stream
    }
  })
  await click('[aria-label="Narration settings"]')
  await until(() => document.body.innerText.includes('Test microphone'))
  await button('Test microphone')
  await until(() => document.querySelector('meter')?.value > 0)
  await delay(700)
  await button('Finish test')
  await until(() => document.querySelector('audio')?.readyState >= 2)
  await click('[role="dialog"] button')
  const record = 'button[aria-label="Record a take"]'
  await click(record)
  await until(() => document.querySelector('button[aria-label="Record a take"]').ariaPressed === 'true')
  await delay(2200)
  await click(record)
  await until(() => !!document.querySelector('[data-timeline-item][aria-label^=Voice]'))
  await click('[data-timeline-item][aria-label^=Voice]')
  await until(() => !!document.querySelector('[name=narration-start]'))
  await input('start', 0.5)
  await input('end', 1.4)
  await button('Re-record range')
  await until(() => document.querySelectorAll('[data-timeline-item][aria-label^=Voice]').length === 3)
  action('Collect Project')
  for (let i = 0; i < 100 && !collected; i++) await delay(100)
  assert(collected)
  const copy = JSON.parse(fs.readFileSync(collected))
  assert.equal(copy.videoPath, 'source.mp4')
  assert.equal(copy.voiceClips.length, 3)
  assert.equal(copy.voiceRecordings.length, 2)
  assert.equal(fs.statSync(video).size, fs.statSync(path.join(path.dirname(collected), copy.videoPath)).size)
  await until(async () => (await window.electronAPI.recentProjects()).length === 2)
  assert(await run(key => JSON.parse(localStorage.getItem('replay-studio-project-covers'))[key].startsWith('data:image/'), file))
  action('Open Previous')
  await until(() => document.body.innerText.includes('Discard changes'))
  await button('Discard changes')
  await until(() => document.body.innerText.includes('Unsaved changes') || document.body.innerText.includes('Recovery draft saved'))
  await until(() => !document.querySelector('[data-timeline-item][aria-label^=Voice]'))
  assert.equal(JSON.parse(fs.readFileSync(file)).videoPath, video)
  console.log('Passed relink, proxy, source save, mic sample, meter, take, replacement, collect, recents and previous version')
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
