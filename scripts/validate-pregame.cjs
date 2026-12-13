// Production Electron smoke test. Uses a synthetic PreGame export and a disposable local profile.
const { app, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-pregame-')))
const video = path.join(root, 'game.mp4')
const file = path.join(root, 'review.rsproj')
const snapshot = path.join(__dirname, 'fixtures/pregame.json')
app.setPath('userData', root)
app.setPath('downloads', root)
execFileSync(require('ffmpeg-static'), ['-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=35',
  '-c:v','libx264','-preset','ultrafast',video])
dialog.showOpenDialog = async (_, options) => ({
  canceled:false, filePaths:[options.title === 'Import PreGame game' ? snapshot :
    options.filters[0].extensions.includes('rsproj') ? file : video],
})
dialog.showSaveDialog = async () => ({canceled:false, filePath:file})

async function check(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')')
  async function until(predicate) {
    for (let i = 0; i < 160; i++) {
      if (await run(predicate)) return
      await delay(80)
    }
    throw Error('Timed out waiting for ' + predicate)
  }
  const click = selector => run(s => document.querySelector(s).click(), selector)
  const button = name => run(label => [...document.querySelectorAll('button')]
    .find(b => b.innerText.trim() === label && !b.disabled && b.getClientRects().length).click(), name)
  const input = (selector, value) => run((s,v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el,v)
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input',{bubbles:true}))
  },selector,value)
  win.setContentSize(1280,875)
  await until(() => !!document.querySelector('[aria-label="Find plays"]'))
  await button('PreGame')
  await until(() => document.body.innerText.includes('Import JSON'))
  await button('Import JSON')
  await until(() => document.body.innerText.includes('Ice Falcons'))
  await button('Choose video')
  await until(() => document.querySelector('[aria-label="PreGame video"]')?.readyState >= 2)
  assert(await run(() => document.querySelector('[aria-label="Select Goal for"]').disabled))
  await input('[aria-label="Game clock"]','15:00')
  await button('Set point')
  await until(() => !document.querySelector('[aria-label="Select Goal for"]').disabled)
  assert(await run(() => document.querySelector('[aria-label="Select Offensive play"]').disabled))
  await input('[aria-label="Matching recording"]','recording-a')
  await until(() => !document.querySelector('[aria-label="Select Offensive play"]').disabled)
  await click('[aria-label="Preview Goal for"]')
  await until(() => !document.querySelector('[aria-label="PreGame video"]').paused)
  await click('[aria-label="Select Goal for"]')
  await click('[aria-label="Select Clean entry"]')
  await click('[aria-label="Select Avery Example shift"]')
  await click('[aria-label="Select Offensive play"]')
  if (process.env.REPLAY_PREGAME_SCREENSHOT) {
    await delay(500)
    fs.writeFileSync(process.env.REPLAY_PREGAME_SCREENSHOT, (await win.webContents.capturePage()).toPNG())
  }
  win.setContentSize(800,600)
  await delay(350)
  assert(await run(() => {
    const dialog = document.querySelector('[role="dialog"]')
    return [...dialog.querySelectorAll('button')].every(b => b.getBoundingClientRect().right <= dialog.getBoundingClientRect().right + 1)
  }), 'Controls overflow a compact window')
  await button('Add 4 clips')
  await until(() => !document.querySelector('[role="dialog"]') && !!document.querySelector('[title^="Save Project"]'))
  await click('[title^="Save Project"]')
  for (let i=0;i<120 && !fs.existsSync(file);i++) await delay(100)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(saved.clips.length,4)
  assert.equal(saved.teamProfile.roster[0].name,'Avery Example')
  assert.equal(saved.teamProfile.forwardLines[0].players[1],saved.teamProfile.roster[0].tag)
  assert.equal(saved.preGame.mediaId,'recording-a')
  assert.equal(saved.preGame.anchors.length,1)
  assert.equal(saved.clips.find(c => c.name.includes('Offensive play')).start,0.5)
  assert.equal(saved.clips.find(c => c.name.includes('Clean entry')).notes,'Carry with support')
  assert.equal(saved.clips.find(c => c.name.includes('Shift')).end,15.5)
  await delay(250)
  await click('[title^="Load Project"]')
  await until(() => document.body.innerText.includes('Clean entry'))
  await delay(650)
  await button('Library')
  await button('PreGame')
  await until(() => document.body.innerText.includes('Already added'))
  assert.equal(await run(() => document.body.innerText.split('Already added').length-1),4)
  assert.equal(await run(() => document.querySelector('[aria-label="Matching recording"]').value),'recording-a')
  console.log('Passed file import, local clock, explicit media match, preview, compact controls, team, shifts, notes, save, reopen and duplicate prevention')
}
app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await check(win)
      app.exit(0)
    } catch (error) {
      console.error(error, await win.webContents.executeJavaScript('document.body.innerText.slice(-1650)'))
      app.exit(1)
    }
  })
})
app.once('quit', () => fs.rmSync(root, {recursive:true, force:true}))
void import(pathToFileURL(path.join(__dirname, '../dist-electron/main.js')).href)
