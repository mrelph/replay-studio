// Run with Electron after a production build. A disposable profile owns all files.
const { app, dialog, Menu } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { once } = require('node:events')
const { pathToFileURL } = require('node:url')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-recovery-')))
const video = path.join(root, 'source.mp4')
const original = path.join(root, 'Game.rsproj')
const moved = path.join(root, 'Moved.rsproj')
app.setPath('userData', root)
app.setPath('downloads', root)
execFileSync(require('ffmpeg-static'), [
  '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6',
  '-c:v', 'libx264', '-preset', 'ultrafast', video,
])
fs.writeFileSync(original, JSON.stringify({
  version: '1.9', name: 'Road game', videoPath: video, sourceDuration: 6, annotations: [],
  teamProfile: {id:'team', name:'Hawks', opponent:'Foxes', season:'2026',
    graphics: {style:'coaching',team:'Hawks',primary:'#00cc99',accent:'#ffaa22',logo:''},
    roster:[{number:'14',name:'Taylor',position:'C'}]},
  clips: [
    {id:'one', name:'Exit', start:0, end:1, tags:['#14 Taylor','Teaching'], notes:'Read the weak side', color:'#11bb88'},
    {id:'two', name:'Pass', start:2, end:3, tags:['#14 Taylor','Positive'], color:'#11bb88'},
  ],
}))
dialog.showOpenDialog = async (_, options) => ({
  canceled: false, filePaths: [options.title === 'Reconnect season project' ? moved : original],
})
dialog.showMessageBox = async (_, options) => {
  assert(options.buttons.includes('Reconnect'))
  return {response:options.buttons.indexOf('Reconnect')}
}
let paused = false
dialog.showMessageBoxSync = (_, options) => {
  assert(options.buttons.includes('Pause exports'))
  paused = true
  return options.buttons.indexOf('Pause exports')
}

async function check(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')')
  async function until(predicate) {
    for (let i = 0; i < 400; i++) {
      if (await run(predicate)) return
      await delay(80)
    }
    throw Error('Timed out waiting for ' + predicate)
  }
  const click = selector => run(s => document.querySelector(s).click(), selector)
  const button = name => run(label => [...document.querySelectorAll('[role="dialog"] button')]
    .find(b => b.innerText.trim() === label && !b.disabled).click(), name)
  const input = (selector, value) => run((s,v) => {
    const el = document.querySelector(s)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el,v)
    el.dispatchEvent(new Event('input',{bubbles:true}))
  },selector,value)
  win.setContentSize(800,600)
  await until(() => !!document.querySelector('[aria-label="Find plays"]'))
  await click('[aria-label="Find plays"]')
  await until(() => document.body.innerText.includes('Go to games'))
  await button('Go to games')
  await button('Add games')
  await until(() => !!document.querySelector('[aria-label="Road game"]'))
  await button('View plays')
  await until(() => document.querySelector('[aria-label="Review season plays"] video')?.readyState >= 2)
  await delay(260)
  assert(await run(() => {
    const controls = document.querySelector('[aria-label="Loop play"]').getBoundingClientRect()
    const dialog = document.querySelector('[role="dialog"]')
    return controls.bottom <= dialog.getBoundingClientRect().bottom && dialog.scrollWidth <= dialog.clientWidth
  }), 'Preview controls clipped in compact layout')
  await click('[aria-label="Loop play"]')
  await run(() => document.querySelector('[aria-label="Loop play"]').dispatchEvent(
    new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true, cancelable:true}),
  ))
  await until(() => document.querySelector('video')?.currentTime >= 2.1)
  await delay(1100)
  assert(await run(() => {
    const v = document.querySelector('video')
    return !v.paused && v.currentTime >= 2 && v.currentTime < 3.1
  }))
  await click('[aria-label="Loop play"]')
  await until(() => document.querySelector('video').paused)
  await click('[aria-label="Mute preview"]')
  await input('[aria-label="Scrub play"]','2.5')
  assert(await run(() => document.querySelector('video').muted && Math.abs(document.querySelector('video').currentTime-2.5) < 0.05))
  await click('[aria-label="Wide preview"]')
  await until(() => document.querySelector('[aria-label="Wide preview"]').getAttribute('aria-pressed') === 'true')
  await button('Grid')
  await until(() => !document.querySelector('[aria-label="Review season plays"] video'))
  await click('[aria-label^="Preview Exit"]')
  await button('Add to reel')
  await input('[aria-label="Search season"]', 'pass')
  await until(() => document.body.innerText.includes('1 matching play'))
  await button('Add matches to reel')
  await button('Reel · 2')
  await button('Save or load reel')
  await input('[aria-label="Season reel name"]', 'Practice')
  await button('Save current reel')
  const download = once(win.webContents.session, 'will-download')
  const dest = path.join(root, 'backup.json')
  win.webContents.session.once('will-download', (_, item) => item.setSavePath(dest))
  await button('Download season backup')
  const [,item] = await download
  if (item.getState() !== 'completed') await once(item, 'done')
  const snapshot = fs.readFileSync(dest, 'utf8')
  assert.equal(JSON.parse(snapshot).reels[0].keys.length,2)
  await click('[aria-label="Remove reel Practice"]')
  await button('Games')
  await click('[aria-label="Edit game Road game"]')
  await button('Remove from library')
  await until(() => document.body.innerText.includes('Build your season from saved projects'))
  fs.renameSync(original, moved)
  await button('Packages')
  const upload = () => run(text => {
    const file = document.querySelector('[aria-label="Season backup"] input[type="file"]')
    const dt = new DataTransfer()
    dt.items.add(new File([text], 'backup.json', {type:'application/json'}))
    file.files = dt.files
    file.dispatchEvent(new Event('change', {bubbles:true}))
  },snapshot)
  await upload()
  await until(() => !!document.querySelector('[aria-label="Review season backup"]'))
  await button('Cancel')
  assert(!await run(() => !!document.querySelector('[aria-label="Load reel Practice"]')))
  await upload()
  await until(() => !!document.querySelector('[aria-label="Review season backup"]'))
  await button('Confirm restore')
  await until(() => !!document.querySelector('[aria-label="Load reel Practice"]'))
  await button('Games')
  await until(() => document.body.innerText.includes('Reconnect project'))
  await button('Reconnect project')
  await until(() => document.querySelector('[aria-label="Road game"]')?.innerText.includes('Open project'))
  await button('Packages')
  await click('[aria-label="Load reel Practice"]')
  await until(() => document.querySelectorAll('[aria-label="Remove play"]').length === 2)
  await button('Packages')
  await button('Select all')
  await button('Queue 1 MP4')
  await button('Queue')
  await until(() => !!document.querySelector('[aria-label="Production progress"]'))
  await delay(120)
  const loaded = once(win.webContents, 'did-finish-load')
  Menu.getApplicationMenu().items.flatMap(menu => menu.submenu?.items || []).find(item => item.label === 'Reload').click()
  await loaded
  assert(paused, 'Did not pause active export')
  await until(() => document.body.innerText.includes('Review interrupted exports'))
  await click('[aria-label="Export queue"]')
  await until(() => document.body.innerText.includes('Resume export'))
  assert(!await run(() => !!document.querySelector('[aria-label="Production progress"]')))
  await button('Resume export')
  await until(() => document.body.innerText.includes('Show in folder'))
  assert.equal(fs.readdirSync(root).filter(f=>f.endsWith('.mp4') && f.includes('Player development')).length,1)
  assert(await run(() => !Object.keys(localStorage).some(key => key.startsWith('replay-export-queue-v1:'))))
  console.log('Passed compact preview, loop and grid, backup review and restore, moved project, reel identity, interrupted export and explicit resume')
}
app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await check(win)
      app.exit(0)
    } catch (error) {
      console.error(error, await win.webContents.executeJavaScript('document.body.innerText.slice(-1200)'))
      app.exit(1)
    }
  })
})
app.once('quit', () => fs.rmSync(root, {recursive:true, force:true}))
void import(pathToFileURL(path.join(__dirname, '../dist-electron/main.js')).href)
