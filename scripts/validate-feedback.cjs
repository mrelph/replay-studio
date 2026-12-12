// Run after a production build with ffprobe on PATH. Uses only temporary fixtures.
const { app, dialog, Menu } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'feedback-check-')))
const profile = path.join(root, 'profile')
const results = path.join(root, 'exports')
fs.mkdirSync(profile)
fs.mkdirSync(results)
app.setPath('userData', profile)
app.setPath('downloads', results)
const source = path.join(root, 'source.mp4')
const voiceFile = path.join(root, 'voice.wav')
const project = path.join(root, 'Feedback.rsproj')
const ffmpeg = require('ffmpeg-static')
execFileSync(ffmpeg, [ '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '8', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', source ])
execFileSync(ffmpeg, [ '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=2843:sample_rate=16000:duration=0.7', voiceFile ])
const players = [{ number: '8', name: 'Alex Park', tag: '#8 Alex Park' }, { number: '21', name: 'Parker Lee', tag: '#21 Parker Lee' }]
const alex = players[0].tag
const parker = players[1].tag
const makeClip = (id, name, start, end, tags) => ({ id, name, start, end, color: '#0000ff', tags, notes: 'SHAREDNOTEFORBIDDEN' })
const clips = [
  makeClip('a', 'Outlet pass', 0.1, 1.2, [alex, 'Positive']),
  makeClip('shared', 'Shared rush', 1.3, 2.5, [alex, parker, 'Teaching']),
  makeClip('c', 'Board battle', 2.6, 3.8, [alex, 'Improvement']),
  makeClip('d', 'Entry read', 3.9, 5, [alex, 'Positive']),
  makeClip('b', 'Net drive', 6, 7, [parker, 'Teaching']),
]
const now = new Date().toISOString()
fs.writeFileSync(project, JSON.stringify({
  version: '1.9', videoPath: source, sourceDuration: 8, name: 'Feedback test', createdAt: now, modifiedAt: now, clips,
  inPoint: 0, outPoint: 8,
  annotations: [{ id: 'ring', type: 'circle', toolType: 'circle', layer: 0, startTime: 2.6, endTime: 3.8,
    fabricData: { type: 'circle', left: 120, top: 90, radius: 49, stroke: '#ff00ff', strokeWidth: 8, fill: 'transparent' } }],
  teamProfile: { id: 'club-test', name: 'The Club', roster: players, graphics: { style: 'broadcast', primary: '#004499', accent: '#ffe400', team: 'The Club', logo: '' } },
  voiceClips: [{ id: 'narration', startTime: 0.2, duration: 0.7, frozen: false, mime: 'audio/wav', data: fs.readFileSync(voiceFile).toString('base64') }],
  playerFeedback: [
    { playerTag: alex, teamProfileId: 'club-test', objectives: 'ALEXOBJECTIVE Keep the outlet open', introCard: true, introSeconds: 2 },
    { playerTag: parker, teamProfileId: 'club-test', comments: 'PARKERCOMMENT Good first look', objectives: 'PARKEROBJECTIVE Drive the net', introCard: false },
    { playerTag: alex, teamProfileId: 'another-team', comments: 'WRONGTEAMCOMMENT' },
  ],
}))
dialog.showOpenDialog = async (_, options) => ({ canceled: false, filePaths: [options.properties.includes('openDirectory') ? results : project] })
dialog.showSaveDialog = async () => ({ canceled: false, filePath: project })

async function check(win) {
  const run = (fn, ...args) => win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`)
  const menu = label => Menu.getApplicationMenu().items.find(x => x.label === 'File').submenu.items.find(x => x.label.startsWith(label)).click()
  async function until(fn, ...args) {
    for (let i = 0; i < 1200; i++) {
      if (await run(fn, ...args)) return
      await delay(25)
    }
    throw Error('Timed out: ' + fn.toString())
  }
  const clickText = (text, scope = 'body') => run((text, scope) => [...document.querySelector(scope).querySelectorAll('button')].find(el => el.textContent.trim() === text).click(), text, scope)
  const clickLabel = label => run(label => document.querySelector(`[aria-label="${label}"]`).click(), label)
  await until(() => !!document.querySelector('header'))
  menu('Load Project')
  await until(() => document.querySelector('video')?.readyState >= 2)
  await clickText('Produce', 'nav[aria-label="Workspace"]')
  await clickLabel('Player feedback')
  await until(() => document.querySelector('[aria-label="Feedback for #8 Alex Park"]'))
  await clickLabel('Include Shared rush')
  await clickLabel('Move Board battle up')
  await clickLabel('Move Board battle up')
  await run(() => {
    const comments = [...document.querySelectorAll('[role="dialog"] label')].find(label => label.textContent.trim() === 'Coach comments').querySelector('textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(comments, 'ALEXCOMMENT Reopen your view <exercise>')
    comments.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await clickText('Close', '[role="dialog"]')
  menu('Save Project')
  await until(() => document.body.innerText.includes('Project saved'))
  const persisted = JSON.parse(fs.readFileSync(project))
  const draft = persisted.playerFeedback.find(entry => entry.playerTag === alex && entry.teamProfileId === 'club-test')
  assert.equal(draft.comments, 'ALEXCOMMENT Reopen your view <exercise>')
  assert.deepEqual(draft.excludedClipIds, ['shared'])
  assert.equal(draft.clipOrder[0], 'c')
  await run(() => { window.oldSource = document.querySelector('video') })
  menu('Load Project')
  await until(() => document.querySelector('video') !== window.oldSource && document.querySelector('video')?.readyState >= 2)
  await clickLabel('Player feedback')
  await until(() => !!document.querySelector('[aria-label="Feedback for #8 Alex Park"]'))
  assert.equal(await run(() => document.querySelector('[role="dialog"] textarea').value), draft.comments)
  assert.equal(await run(() => document.querySelector('[aria-label="Include Shared rush"]').checked), false)
  await run(() => [...document.querySelectorAll('[role="dialog"] label')].find(label => label.textContent.startsWith('PDF with')).querySelector('input').click())
  await until(() => [...document.querySelectorAll('[role="dialog"] button')].some(el => el.textContent.trim() === 'Export feedback' && !el.disabled))
  await clickText('Export feedback', '[role="dialog"]')
  await until(() => {
    const modal = document.querySelector('[role="dialog"]')
    if (!modal.innerText.includes('Exporting MP4') || modal.querySelector('progress').value < 1) return false
    ;[...modal.querySelectorAll('button')].find(el => el.textContent.trim() === 'Cancel export').click()
    return true
  })
  await until(() => document.querySelector('[role="dialog"]').innerText.includes('Export cancelled.'))
  assert.deepEqual(fs.readdirSync(path.join(results, fs.readdirSync(results)[0])), [])
  await clickText('Retry unfinished', '[role="dialog"]')
  // Click as soon as Chromium observes a PDF job; this is after the finished MP4 is published.
  await until(() => {
    if (!document.querySelector('[role="dialog"]').innerText.includes('Building PDF summary')) return false
    const cancel = [...document.querySelectorAll('[role="dialog"] button')].find(el => el.textContent.trim() === 'Cancel export')
    cancel.click()
    return true
  })
  await until(() => document.querySelector('[role="dialog"]').innerText.includes('Export cancelled.'))
  const destination = path.join(results, fs.readdirSync(results)[0])
  const firstVideo = path.join(destination, '01 - #8 Alex Park.mp4')
  const videoBeforeRetry = fs.statSync(firstVideo)
  assert.deepEqual(fs.readdirSync(destination), ['01 - #8 Alex Park.mp4'])
  await clickText('Retry unfinished', '[role="dialog"]')
  await until(() => document.querySelector('[role="dialog"]').innerText.includes('2 of 2 player packages saved'))
  const names = fs.readdirSync(destination).sort()
  assert.deepEqual(names, ['01 - #8 Alex Park.mp4', '01 - #8 Alex Park.pdf', '02 - #21 Parker Lee.mp4', '02 - #21 Parker Lee.pdf'])
  assert.equal(fs.statSync(firstVideo).mtimeMs, videoBeforeRetry.mtimeMs)
  const ffprobe = name => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-show_streams', '-of', 'json', path.join(destination, name)], { encoding: 'utf8' }))
  const first = ffprobe(names[0])
  const second = ffprobe(names[2])
  assert.deepEqual(first.chapters.map(({ tags }) => tags.title), ['Player introduction', 'Improvement · Board battle', 'Positive · Outlet pass', 'Positive · Entry read'])
  assert.deepEqual(second.chapters.map(({ tags }) => tags.title), ['Teaching · Shared rush', 'Teaching · Net drive'])
  assert(first.streams.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac'))
  assert(!second.streams.some(stream => stream.codec_type === 'audio'))
  const audio = execFileSync(ffmpeg, ['-v', 'error', '-ss', '3.6', '-i', firstVideo, '-t', '0.5', '-vn', '-f', 's16le', '-'], { maxBuffer: 2e6 })
  assert(audio.some(byte => byte > 16), 'Expected existing narration in first player’s MP4')
  for (const [name, count] of [[names[1], 3], [names[3], 2]]) {
    const data = fs.readFileSync(path.join(destination, name)).toString('latin1')
    assert(data.startsWith('%PDF-'))
    assert.equal((data.match(/\/Subtype \/Image/g) || []).length, count)
  }
  console.log('PASSED: curation persistence, per-player output/chapter order, existing narration, MP4 cancel/retry, PDF cancel/retry without re-encoding, and real still images')

}

app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', async () => {
    try {
      await check(win)
      app.exit(0)
    } catch (error) {
      console.error(error, await win.webContents.executeJavaScript('document.body.innerText.slice(-1800)'))

      app.exit(1)
    }
  })
})
app.once('quit', () => {
  try { fs.rmSync(root, { recursive: true, force: true }) }
  catch { console.warn('Temporary profile still in use', root) }
})
void import(pathToFileURL(path.join(__dirname, '../dist-electron/main.js')).href)
