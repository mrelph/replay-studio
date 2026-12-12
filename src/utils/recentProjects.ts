// Capture an already decoded frame. Opening the home screen never needs to
// mount a network drive or decode all recent project files.
const key = 'replay-studio-project-covers'

export function projectCovers(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(key) || '{}') || {} }
  catch { return {} }
}

export async function rememberProject(file: string, video: HTMLVideoElement | null) {
  try {
    const canonical = await window.electronAPI.projectHistory(file)
    if (!canonical || !video || video.readyState < 2 || !video.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = 192
    canvas.height = 108
    const context = canvas.getContext('2d')
    if (!context) return
    const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight)
    const width = video.videoWidth * scale
    const height = video.videoHeight * scale
    context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
    const covers = projectCovers()
    delete covers[canonical]
    covers[canonical] = canvas.toDataURL('image/jpeg', 0.72)
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(covers).slice(-8))))
  } catch { /* A missing thumbnail must never turn a successful save into an error. */ }
}

export async function forgetProject(file: string) {
  await window.electronAPI.projectHistory(file, true)
  const covers = projectCovers()
  delete covers[file]
  localStorage.setItem(key, JSON.stringify(covers))
}

/** Keep a collected folder portable after Save. Recovery drafts always use absolute paths. */
export function projectVideoReference(file: string, source: string) {
  const directory = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const folder = directory(file)
  return folder && folder === directory(source) ? source.slice(folder.length) : source
}
