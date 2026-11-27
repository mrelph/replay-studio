const { app, BrowserWindow } = require('electron')
const path = require('node:path')

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  await win.loadFile(path.join(__dirname, 'index.html'))
  let code = 0
  try {
    const result = await win.webContents.executeJavaScript('window.spikeResult')
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    if (!result.pass) code = 1
  } catch (err) {
    process.stdout.write('spike failed: ' + String(err) + '\n')
    code = 2
  }
  app.exit(code)
})
