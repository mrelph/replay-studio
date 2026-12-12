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
function commentary(hz) {
  return execFileSync(require('ffmpeg-static'), ['-loglevel','error','-f','lavfi','-i','sine=frequency='+hz+':duration=0.75','-f','wav','-']).toString('base64')
}
fs.writeFileSync(file, JSON.stringify({
  version: '1.9', name: 'Test', videoPath: 'missing-folder/source.mp4',
  annotations: [{ id:'mark', toolType:'rect', startTime:0, endTime:0.95, layer:0,
    fabricData:{type:'rect',angle:0,opacity:1,scaleX:1,scaleY:1,strokeWidth:0,left:120,top:90,width:200,height:100,fill:'#ff00ff'} }],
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
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(root,'season.mp4') })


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
  await until(() => document.body.innerText.includes('Add games'))
  await button('Add games')
  await until(() => document.querySelectorAll('article').length >= 2)
  await inspect('season')
  await button('Plays')
  await input('[aria-label="Search season"]', 'Taylor pressure')
  await until(() => document.body.innerText.includes('2 matching plays'))
  await input('[aria-label="Season collection name"]', 'First passes')
  await button('Save collection')
  await button('Clear filters')
  await until(() => document.body.innerText.includes('6 matching plays'))
  await button('First passes')
  await until(() => document.body.innerText.includes('2 matching plays'))
  await button('Add matches to reel')
  await button('Players')
  await until(() => !!document.querySelector('[aria-label="Season objective"]'))
  await input('[aria-label="Season objective"]', 'Look up before receiving')
  await button('Add objective')
  const report = path.join(root,'report.html')
  const downloaded = new Promise((resolve, reject) => {
    win.webContents.session.once('will-download', (_, item) => {
      item.setSavePath(report)
      item.once('done', (_, state) => state === 'completed' ? resolve() : reject(Error(state)))
    })
  })
  await button('Download report')
  await Promise.race([downloaded,delay(5000).then(() => { throw Error('No report downloaded') })])
  assert(fs.readFileSync(report,'utf8').includes('Look up before receiving'))
  await button('Before and after')
  await until(() => document.querySelector('[aria-label="Shared clip position"]')?.disabled === false)
  await button('Play both')
  await until(() => {
    const videos = [...document.querySelectorAll('video[aria-label^="Before clip"],video[aria-label^="After clip"]')]
    return videos.length === 2 && videos.every(v => !v.paused && v.currentTime > 0.05)
  })
  await inspect('development')
  await button('Reel · 2')
  await click('[aria-label="Move play down"]')
  await run(() => [...document.querySelectorAll('label')].find(el => el.textContent.includes('Saved narration')).querySelector('input').click())
  await button('Export MP4')
  await until(() => document.body.innerText.includes('Saved season.mp4'))
  assert.ok(fs.statSync(path.join(root,'season.mp4')).size > 1000)
  const reel = path.join(root, 'season.mp4')
  function pixel(t) {
    return execFileSync(require('ffmpeg-static'), ['-loglevel','error','-ss',String(t),'-i',reel,'-vf','crop=8:8:250:180','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
  }
  function tone(t,hz) {
    const pcm = execFileSync(require('ffmpeg-static'), ['-loglevel','error','-ss',String(t),'-i',reel,'-t','0.3','-ac','1','-ar','48000','-f','s16le','-'])
    let a=0,b=0
    for(let i=0;i<pcm.length/2;i++){
      const x=pcm.readInt16LE(2*i), angle=2*Math.PI*i*hz/48000
      a+=x*Math.sin(angle)
      b+=x*Math.cos(angle)
    }
    return Math.hypot(a,b)/(pcm.length/2)
  }
  assert(pixel(2.5)[1]>190 && pixel(3.5)[0]>190 && pixel(3.5)[2]>190,'Reordered project graphics missing')
  assert(tone(2.35,3600)>100 && tone(2.35,2400)<30 && tone(3.35,2400)>100 && tone(3.35,3600)<30,'Per-project commentary mismatch')
  await button('Players')
  await until(() => document.body.innerText.includes('Look up before receiving'))
  await button('Packages')
  await input('[aria-label="Season reel name"]','Pass review')
  await button('Save current reel')
  await until(() => !!document.querySelector('[aria-label="Load reel Pass review"]'))
  const backup = path.join(root,'season.json')
  const received = new Promise((resolve,reject) => {
    win.webContents.session.once('will-download', (_,item) => {
      item.setSavePath(backup)
      item.once('done', (_,state) => state === 'completed' ? resolve() : reject(Error(state)))
    })
  })
  await button('Download season backup')
  await Promise.race([received,delay(5000).then(() => {throw Error('No backup')})])
  const snapshot = JSON.parse(fs.readFileSync(backup))
  assert.equal(snapshot.games.length,2)
  assert.equal(snapshot.reels[0].keys.length,2)
  assert(JSON.stringify(snapshot.developmentJournal).includes('Look up before receiving'))
  await button('Select all')
  await button('Queue 2 MP4s')
  await button('Queue')
  await until(() => document.querySelectorAll('[role="dialog"] article').length === 3)
  await run(() => [...document.querySelectorAll('[role="dialog"] article')].at(-1).querySelector('button').click())
  await until(() => document.body.innerText.includes('Retry'))
  await button('Retry')
  await until(() => [...document.querySelectorAll('[role="dialog"] article')].every(el => el.innerText.includes('Show in folder')))
  assert.equal(fs.readdirSync(root).filter(f=>f.endsWith('.mp4') && f.includes('Player development')).length,2)
  await button('Packages')
  await click('[aria-label="Load reel Pass review"]')
  await until(() => document.querySelectorAll('[aria-label="Remove play"]').length === 2)
  await button('Games')
  await button('Refresh')
  await until(() => document.querySelectorAll('article').length >= 2)
  await button('Plays')
  await until(() => document.body.innerText.includes('2 matching plays'))
  console.log('Passed multi-game collection, player report, comparison, graphics, isolated commentary, backup, saved reel, queued packages and retry')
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
