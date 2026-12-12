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
  clips: [{ id: 'clip', name: 'Test clip', start: 0, end: 3, tags: [], color: '#008800' }],
}))

dialog.showOpenDialog = async (_, options) => ({
  canceled: false, filePaths: [options.properties.includes('openDirectory') ? root : file],
})
dialog.showSaveDialog = async (_,opts) => ({ canceled: false, filePath: opts?.title === 'Export season reel' ? path.join(root,'coach.mp4') : file })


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
  const setSelect = (selector, value) => run((s, next) => {
    const select = document.querySelector(s)
    select.value = next
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, selector, value)
  const point = (x, y) => run((px, py) => {
    const board = document.querySelector('[aria-label="Actual positions"]')
    const { left, top, width, height } = board.getBoundingClientRect()
    board.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, button: 0, clientX: left + width * px, clientY: top + height * py,
    }))
  }, x, y)
  await button('Tactics')
  await button('New tactical play')
  await until(() => !!document.querySelector('#tactics-output'))
  await setInput('[aria-label="Tactical playback position"]','1000')
  for (let i=0; i<7; i++) await run(() => {
    document.querySelector('[aria-label="Player 1"]').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight',shiftKey:true,bubbles:true}))
  })
  await setInput('[aria-label="Tactical playback position"]', '200')
  await setSelect('[aria-label="Player highlight"]', 'pulse')
  await button('Passing lane')
  await point(0.16, 0.9)
  await point(0.75, 0.9)
  await button('Coverage zone')
  await point(0.14, 0.36)
  await point(0.26, 0.52)
  await setInput('[aria-label="Zone label"]', 'Read lane')
  await setSelect('#tactics-output', 'comparison')
  await setInput('[aria-label="Play name"]','Pass and move')
  await button('Save sequence')
  await setSelect('[aria-label="Load tactical sequence"]', '0')
  await setSelect('[aria-label="Load tactical sequence"]', '2')
  assert.equal(await run(() => document.querySelector('#tactics-output').value), 'comparison')
  await until(() => [...document.querySelectorAll('button')].some(b => b.innerText === 'Add play' && !b.disabled))
  await button('Add play')
  await until(() => document.body.innerText.includes('Tactical play added'))
  await delay(3500)
  action('Save Project')
  await until(() => document.body.innerText.includes('Project saved'))
  const saved = JSON.parse(fs.readFileSync(file))
  const play = saved.annotations.find(item => item.toolType === 'tactical-play')
  assert.equal(play.drawIn,3)
  assert.equal(saved.annotations.filter(item => item.toolType === 'freeze').length,1)
  assert.equal(play.name,'Pass and move')
  assert.equal(play.fabricData.objects.filter(o => o.type === 'image').length,2)
  const marker = play.fabricData.objects[0].text
  const { actual } = JSON.parse(marker.slice(marker.indexOf(' ') + 1)).play
  assert.equal(actual.players[0].highlight.style, 'pulse')
  assert.deepEqual(actual.lanes[0].timing, { start: 0.2, end: 0.45 })
  assert.equal(actual.zones[0].label, 'Read lane')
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
  function sample(time, movie = clip) {
    return execFileSync(require('ffmpeg-static'), ['-loglevel','error','-ss',String(time),'-i',path.join(root,movie),'-vf','scale=1280:720','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'],{maxBuffer:12e6})
  }
  function playerX(time, movie = clip) {
    const pixels = sample(time, movie)
    let total = 0, count = 0
    for (let y = 235; y < 300; y++) for (let x = 100; x < 430; x++) {
      const i = (1280*y+x)*3
      if (pixels[i] > 200 && pixels[i+1] > 135 && pixels[i+1] < 220 && pixels[i+2] < 145) { total+=x; count++ }
    }
    assert.ok(count > 40,'Missing actual marker at ' + time + 's, count ' + count)
    return total/count
  }
  const positions = [0.2,1.5,2.8].map(t => playerX(t))
  assert(positions[1] > positions[0]+35 && positions[2] > positions[1]+35,JSON.stringify(positions))
  function laneExtent(time, movie = clip) {
    const pixels = sample(time, movie)
    let extent = 0
    for (let y = 487; y < 505; y++) for (let x = 109; x < 500; x++) {
      const i = (1280*y+x)*3
      if (pixels[i] > 180 && pixels[i+1] > 125 && pixels[i+2] < 135) extent = Math.max(extent, x)
    }
    const zoneCenter = (1280 * 340 + 140) * 3
    return { extent, zoneRed: pixels[zoneCenter] }
  }
  const cueSamples = [0.2, 0.97, 2.8].map(t => laneExtent(t))
  assert.equal(cueSamples[0].extent, 0, JSON.stringify(cueSamples))
  assert(cueSamples[1].extent > 210 && cueSamples[1].extent < 360 && cueSamples[2].extent > 460, JSON.stringify(cueSamples))
  assert(cueSamples[1].zoneRed > cueSamples[0].zoneRed + 10 && cueSamples[2].zoneRed < cueSamples[1].zoneRed - 10, JSON.stringify(cueSamples))
  await run(() => [...document.querySelectorAll('[role="dialog"] button')].find(b=>b.innerText.trim()==='Close').click())
  await button('Library')
  await button('Season library')
  await until(() => document.body.innerText.includes('Add games'))
  await button('Add games')
  await until(() => document.body.innerText.includes('View plays'))
  await button('View plays')
  await button('Add matches to reel')
  await button('Reel · 1')
  await button('Export MP4')
  await until(() => document.body.innerText.includes('Saved coach.mp4'))
  const season = [0.2,1.5,2.8].map(t => playerX(t+2,'coach.mp4'))
  assert(season.every((x,i)=>Math.abs(x-positions[i])<5),JSON.stringify({positions,season}))
  const seasonCues = [0.2, 0.97, 2.8].map(t => laneExtent(t + 2, 'coach.mp4'))
  assert(seasonCues.every((cue, i) => Math.abs(cue.extent - cueSamples[i].extent) < 8 && Math.abs(cue.zoneRed - cueSamples[i].zoneRed) < 8), JSON.stringify({ cueSamples, seasonCues }))
  console.log('Passed tactical sequences, keyframes, timed graphics, project reopen and matching animation in clip and season MP4s', { positions, season, cueSamples, seasonCues })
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
