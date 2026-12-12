// Run with Electron after a production build. All fixtures are temporary.
// Set REPLAY_PRESENTATION_SCREENSHOT to save the reopened board at 920 × 680.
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
function commentary(hz) {
  return execFileSync(require('ffmpeg-static'), ['-loglevel','error','-f','lavfi','-i','sine=frequency='+hz+':duration=0.75','-f','wav','-']).toString('base64')
}
fs.writeFileSync(file, JSON.stringify({
  version: '1.9', name: 'Test', videoPath: 'missing-folder/source.mp4',
  annotations: [{ id:'mark', toolType:'rect', startTime:0, endTime:0.95, layer:0,
    fabricData:{type:'rect',left:120,top:90,width:200,height:100,fill:'#ff00ff'} }],
  voiceClips:[{id:'same',startTime:0.1,duration:0.75,frozen:false,mime:'audio/wav',data:commentary(2400)}],
  sourceDuration: 4, audioMix: mix,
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

const second = path.join(root,'Game2.rsproj')
const secondGame = JSON.parse(fs.readFileSync(file))
secondGame.name = 'Game 2'
secondGame.annotations[0].fabricData.fill = '#00ff00'
secondGame.voiceClips[0].data = commentary(3600)
secondGame.teamProfile.opponent = 'Bears'
secondGame.videoPath = path.join(root,'second.mp4')
fs.copyFileSync(video,secondGame.videoPath)
fs.writeFileSync(second, JSON.stringify(secondGame))
dialog.showOpenDialog = async (_, options) => ({
  canceled: false, filePaths: options.properties.includes('multiSelections') ? [file,second] : [options.properties.includes('openDirectory') ? root : file],
})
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
  await button('Library')
  await button('Season library')
  await button('Games')
  await until(() => document.body.innerText.includes('Add games'))
  await button('Add games')
  await until(() => document.querySelectorAll('article').length >= 2)

  await button('Presentation')
  await until(() => !!document.querySelector('[aria-label="Coaching presentation"] canvas'))
  await inspect('storyboard')
  const scopedButton = label => run(name => Array.from(document.querySelector('[aria-label="Coaching presentation"]').querySelectorAll('button'))
    .find(b => b.innerText.trim() === name).click(), label)
  const field = (caption, value) => run((name, v) => {
    const labels = Array.from(document.querySelector('[aria-label="Coaching presentation"]').querySelectorAll('label'))
    const wrapper = labels.find(el => el.firstChild.textContent.trim() === name)
    if (!wrapper) throw Error('Missing field ' + name)
    const control = wrapper.querySelector('input, textarea, select')
    const prop = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')
    control.focus()
    prop.set.call(control, v)
    control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  }, caption, value)
  const blur = () => run(() => document.activeElement.blur())
  const title = async value => { await field('Slide title', value); await blur() }
  async function duration() { await field('Duration (sec)', '1'); await blur() }
  const titles = () => run(() => [...document.querySelectorAll('[aria-label="Slide order"] li button[aria-pressed] .font-medium')].map(el => el.textContent))
  const opening = await run(() => {
    const c = document.querySelector('[aria-label="Coaching presentation"] canvas')
    return [...c.getContext('2d').getImageData(2, 2, 1, 1).data]
  })
  assert.deepEqual(opening, [255, 170, 34, 255])

  await duration()
  await scopedButton('Chapter')
  await title('Controlled exits')
  await duration()
  await scopedButton('Diagram')
  await title('Weak-side support')
  await duration()
  await scopedButton('Route')
  for (const coordinate of [0.2, 0.55]) await run(x => {
    const board = document.querySelector('svg[aria-label="Recommended positions"]')
    const r = board.getBoundingClientRect()
    board.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, clientX: r.left + r.width * x, clientY: r.top + r.height * 0.4 }))
  }, coordinate)
  await scopedButton('Preview slide')
  await until(() => !!document.querySelector('[aria-label="Weak-side support slide preview"]'))
  const diagram = await run(() => {
    const c = document.querySelector('[aria-label="Weak-side support slide preview"]')
    return [...c.getContext('2d').getImageData(300, 155, 1, 1).data]
  })
  assert.deepEqual(diagram, [20, 44, 59, 255])

  await scopedButton('Discussion')
  await title('Where is the second layer?')
  await field('Discussion prompt', 'What should the weak-side forward read?')
  await duration()
  const options = await run(() => [...document.querySelector('[aria-label="Choose clip to add"]').options].filter(o => o.value).map(o => o.value))
  await input('[aria-label="Choose clip to add"]', options[0])
  await scopedButton('Add clip')
  await scopedButton('Comparison')
  await title('Compare two games')
  await field('Left clip', options[0])
  await field('Right clip', options[3])

  assert.deepEqual(await titles(), ['Team film session', 'Controlled exits', 'Weak-side support', 'Where is the second layer?', 'First pass', 'Compare two games'])
  await run(() => document.querySelector('[aria-label="Reorder Controlled exits"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  assert.deepEqual((await titles()).slice(0, 2), ['Controlled exits', 'Team film session'])
  await run(() => {
    const first = document.querySelector('[aria-label="Reorder Controlled exits"]')
    const transfer = new DataTransfer()
    first.dispatchEvent(new DragEvent('dragstart', { dataTransfer: transfer, bubbles: true, cancelable: true }))
  })
  await run(() => {
    const second = document.querySelector('[aria-label="Reorder Team film session"]').closest('li')
    const transfer = new DataTransfer()
    second.dispatchEvent(new DragEvent('dragover', { dataTransfer: transfer, bubbles: true, cancelable: true }))
    second.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
  })
  assert.deepEqual((await titles()).slice(0, 2), ['Team film session', 'Controlled exits'])

  await field('Storyboard name', 'Exits on both sides')
  await scopedButton('Save storyboard')
  const saved = await run(() => JSON.parse(localStorage.getItem('replay-presentations-v1'))[0])
  assert.equal(saved.name, 'Exits on both sides')
  assert.equal(saved.items[2].scene.lanes.length, 1)
  assert.deepEqual(saved.items.filter(item => 'seconds' in item).map(item => item.seconds), [1, 1, 1, 1])
  await scopedButton('New')
  assert.equal((await titles()).length, 1)
  await input('[aria-label="Open saved storyboard"]', saved.id)
  assert.equal((await titles()).length, 6)
  await inspect('reopened storyboard')
  win.setSize(920, 680)
  await inspect('narrow storyboard')
  const screenshot = process.env.REPLAY_PRESENTATION_SCREENSHOT
  if (screenshot) {
    await run(() => {
      document.activeElement?.blur()
      document.querySelector('[role="dialog"] .overflow-y-auto').scrollTop = 0
      document.querySelector('[class~="z-[100]"] button')?.click()
    })
    await delay(240)
    const still = await win.webContents.capturePage()
    fs.writeFileSync(path.resolve(screenshot), still.toPNG())
  }
  await scopedButton('Present')
  await until(() => !!document.querySelector('[aria-label="Present film session"] video')?.videoWidth)
  const media = await run(() => {
    const video = document.querySelector('[aria-label="Present film session"] video')
    return [video.videoWidth, video.videoHeight]
  })
  assert.deepEqual(media, [1920, 1080])
  await input('[aria-label="Jump to slide"]', '3')
  await until(() => document.body.innerText.includes('Discussion pause · Press Space to continue'))
  assert.equal(await run(() => document.querySelector('[aria-label="Present film session"] video').paused), true)
  await run(() => document.querySelector('[aria-label="Present film session"]').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })))
  await until(() => document.querySelector('[aria-label="Jump to slide"]')?.value === '4')
  await click('[aria-label="End presentation"]')
  await until(() => !document.querySelector('[aria-label="Present film session"]'))
  console.log('Passed branding, diagram, keyboard and drag ordering, named multi-game reopen, narrow layout, 1080p playback, and auto discussion hold + resume')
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
