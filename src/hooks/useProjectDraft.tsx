import { captureCoaching, subscribeCoaching } from '@/utils/projectCoaching'
import { useGraphicsStore } from '@/stores/graphicsStore'
import { useMicrophone } from '@/voice/microphone'
import { projectVideoReference, rememberProject } from '@/utils/recentProjects'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDrawingStore } from '@/stores/drawingStore'
import { useClipStore } from '@/stores/clipStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { useReelStore } from '@/stores/reelStore'
import { useCameraStore } from '@/stores/cameraStore'
import { useVideoStore } from '@/stores/videoStore'
import { useAppStore } from '@/stores/appStore'
import { useTakeRecording, takeRunning } from '@/voice/takeRecording'
import { useVoiceRecording, voiceRecordingRunning } from '@/voice/voiceRecording'
import { finishCalloutEdit } from '@/components/Canvas/tools/calloutEdit'
import { Button, Modal, toast } from '@/components/ui'
import { ProjectDraft, type DraftStatus } from '@/utils/projectDraft'
import { serializeProject, serializeVoice, exportProjectToJSON, importProjectFromJSON } from '@/utils/projectSerializer'

async function snapshot(path: string | null) {
  if (!path) throw new Error('No video loaded')
  const { inPoint, outPoint } = useVideoStore.getState()
  const { clips, mixLevels, duck } = useVoiceStore.getState()
  const project = serializeProject(useDrawingStore.getState().annotations, path, inPoint, outPoint,
    undefined, useClipStore.getState().clips, useSpeedStore.getState().regions,
    undefined, undefined, useCameraStore.getState().keys, useReelStore.getState().reels)
  captureCoaching(project)
  const graphics = useGraphicsStore.getState()
  if (graphics.configured) project.graphics = graphics.kit
  project.sourceDuration = useVideoStore.getState().duration || undefined
  project.audioMix = { ...mixLevels, duck }
  const voice = await serializeVoice(clips)
  if (voice.voiceClips.length !== clips.length) throw new Error('Missing narration')
  project.voiceClips = voice.voiceClips
  if (voice.voiceRecordings.length) project.voiceRecordings = voice.voiceRecordings
  return exportProjectToJSON(project)
}

const statusLabel: Record<DraftStatus, string> = {
  clean: '', pending: 'Unsaved changes', writing: 'Saving recovery draft…',
  ready: 'Recovery draft saved', failed: 'Draft failed · Save now',
}

export function useProjectDraft() {
  const reelDirty = useRef(false)
  const path = useRef<string | null>(null)
  const portable = useRef(false)
  const projectPath = useRef<string | null>(null)
  const [status, setStatus] = useState<DraftStatus>('clean')
  const [draft] = useState(() => new ProjectDraft({
    snapshot: () => snapshot(path.current),
    write: json => window.electronAPI.writeRecoveryDraft(json),
    discard: () => window.electronAPI.discardRecoveryDraft(),
    status: next => {
      setStatus(next)
      if (next !== 'clean') window.electronAPI?.setProjectDirty(true)
    },
  }))
  const saving = useRef(false)
  const syncGuard = useCallback(() => {
    window.electronAPI?.setProjectDirty(saving.current || useMicrophone.getState().sampling || draft.dirty || reelDirty.current || useAppStore.getState().exportRunning ||
      !!useVoiceRecording.getState().recording || useVoiceRecording.getState().pending > 0 ||
      !!useTakeRecording.getState().take || useTakeRecording.getState().finalizing)
  }, [draft])
  const onReelDirty = useCallback((dirty: boolean) => {
    reelDirty.current = dirty
    syncGuard()
  }, [syncGuard])
  const [recovery, setRecovery] = useState<{ json: string; label: string } | null>(null)
  const startup = useRef(true)
  const decision = useRef<((answer: 'save' | 'discard' | 'cancel') => void) | null>(null)
  const [asking, setAsking] = useState(false)
  const answer = (choice: 'save' | 'discard' | 'cancel') => {
    const respond = decision.current
    decision.current = null
    setAsking(false)
    respond?.(choice)
  }

  useEffect(() => {
    const api = window.electronAPI
    if (!api) { startup.current = false; return }
    let alive = true
    void api.readRecoveryDraft().then(json => {
      if (!alive) return
      if (json === null) { startup.current = false; return }
      let label = 'Unreadable draft'
      try {
        const project = importProjectFromJSON(json)
        label = [project.videoPath?.split(/[\\/]/).pop(), new Date(project.modifiedAt).toLocaleString()].filter(Boolean).join(' · ')
      } catch { /* Let the user keep a copy even if the draft cannot be loaded. */ }
      setRecovery({ json, label })
    }).catch(() => {
      if (alive) {
        startup.current = false
        toast('error', 'Could not read the local recovery draft')
      }
    })

    const edited = () => { if (path.current) draft.edit() }
    const off = [
      useDrawingStore.subscribe((a, b) => {
        if (a.annotations !== b.annotations || (a.undoStack !== b.undoStack && a.undoStack.length)) edited()
      }),
      useVideoStore.subscribe((a, b) => { if (a.inPoint !== b.inPoint || a.outPoint !== b.outPoint) edited() }),
      useClipStore.subscribe((a, b) => { if (a.clips !== b.clips) edited() }),
      useSpeedStore.subscribe((a, b) => { if (a.regions !== b.regions) edited() }),
      useVoiceStore.subscribe((a, b) => { if (a.clips !== b.clips || a.mixLevels !== b.mixLevels || a.duck !== b.duck) edited() }),
      useGraphicsStore.subscribe(edited),
      subscribeCoaching(edited),
      useCameraStore.subscribe((a, b) => { if (a.keys !== b.keys) edited() }),
      useReelStore.subscribe((a, b) => { if (a.reels !== b.reels) edited() }),
      useAppStore.subscribe((a, b) => { if (a.exportRunning !== b.exportRunning) syncGuard() }),
      useMicrophone.subscribe((a, b) => { if (a.sampling !== b.sampling) syncGuard() }),
      useTakeRecording.subscribe(syncGuard),
      useVoiceRecording.subscribe(syncGuard),
    ]
    return () => { alive = false; off.forEach(remove => remove()); draft.stop() }
  }, [draft, syncGuard])

  const canvas = useDrawingStore(s => s.canvas)
  useEffect(() => {
    if (!canvas) return
    const change = () => { if (path.current) draft.edit() }
    canvas.on('object:modified', change)
    canvas.on('text:changed', change)
    return () => {
      canvas.off('object:modified', change)
      canvas.off('text:changed', change)
    }
  }, [canvas, draft])

  const suspend = useCallback(() => { path.current = null }, [])
  const begin = useCallback((video: string, file: string | null, recovered = false, relative = false) => {
    portable.current = relative
    path.current = video
    projectPath.current = file
    if (recovered) {
      startup.current = false
      setRecovery(null)
      draft.edit()
    }
  }, [draft])

  const clear = useCallback(async (revision?: number) => {
    try {
      const done = await draft.clear(revision)
      syncGuard()
      if (!done) toast('info', 'New edits are still unsaved')
      return done
    } catch {
      toast('error', 'Could not remove the recovery draft. Please try again.')
      return false
    }
  }, [draft, syncGuard])

  const [collecting, setCollecting] = useState(false)
  const persist = useCallback(async (collect: boolean) => {
    if (!window.electronAPI || !path.current || saving.current) return false
    if (reelDirty.current) {
      toast('info', 'Save the reel or discard its changes first')
      return false
    }
    if (useMicrophone.getState().sampling || voiceRecordingRunning() || useVoiceRecording.getState().pending > 0 || takeRunning()) {
      toast('info', 'Finish recording before saving')
      return false
    }
    finishCalloutEdit()
    saving.current = true
    try {
      if (collect) {
        setCollecting(true)
        syncGuard()
        const file = await window.electronAPI.collectProject(path.current, await snapshot(path.current))
        if (!file) return false
        void rememberProject(file, useVideoStore.getState().videoElement)
        toast('success', 'Portable copy created. You’re still editing the original.')
        return true
      }
      const file = await window.electronAPI.saveProject(projectPath.current || 'project.rsproj')
      if (!file) return false
      const revision = draft.revision
      const result = await window.electronAPI.writeFile(file, await snapshot(portable.current ? projectVideoReference(file, path.current) : path.current))
      if (!result.success) throw new Error(result.error)
      projectPath.current = file
      void rememberProject(file, useVideoStore.getState().videoElement)
      toast('success', 'Project saved')
      return await clear(revision)
    } catch {
      toast('error', collect ? 'Could not collect the project. Check disk space and folder permissions.' : 'Could not save the project. Your edits are still open.')
      return false
    } finally {
      saving.current = false
      setCollecting(false)
      syncGuard()
    }
  }, [clear, draft, syncGuard])
  const save = useCallback(() => persist(false), [persist])
  const collect = useCallback(() => {
    if (!path.current) { toast('info', 'Open a video to collect your project'); return }
    void persist(true)
  }, [persist])

  const leaving = useRef(false)
  const confirmLeave = useCallback(async () => {
    if (startup.current || leaving.current || saving.current) return false
    if (reelDirty.current) {
      toast('info', 'Save the reel or discard its changes before leaving')
      return false
    }
    if (useMicrophone.getState().sampling || voiceRecordingRunning() || useVoiceRecording.getState().pending > 0 || takeRunning() || useAppStore.getState().exportRunning) {
      toast('info', 'Finish recording or exporting first')
      return false
    }
    finishCalloutEdit()
    if (!draft.dirty) return true
    leaving.current = true
    try {
      useVideoStore.getState().videoElement?.pause()
      const choice = await new Promise<'save' | 'discard' | 'cancel'>(resolve => {
        decision.current = resolve
        setAsking(true)
      })
      if (choice === 'save') return await save()
      if (choice === 'discard') return await clear()
      return false
    } finally { leaving.current = false }
  }, [clear, draft, save])

  useEffect(() => window.electronAPI?.onProjectCloseRequested(id => {
    void confirmLeave().then(allow => window.electronAPI.respondToProjectClose(id, allow),
      () => window.electronAPI.respondToProjectClose(id, false))
  }), [confirmLeave])

  const finishRecovery = async (copy: boolean) => {
    if (!recovery) return
    if (copy) {
      try {
        const name = await window.electronAPI.saveProject('Recovered project.rsproj')
        if (!name) return
        const result = await window.electronAPI.writeFile(name, recovery.json)
        if (!result.success) throw new Error(result.error)
      } catch { toast('error', 'Could not save a copy'); return }
    }
    if (await clear()) {
      startup.current = false
      setRecovery(null)
    }
  }

  const dialogs = (restore: (json: string) => void) => <>
    <Modal open={collecting} disableClose title="Collecting project and original video…" onClose={() => {}}>
      <p role="status" className="px-6 py-4 text-sm text-text-secondary">Large recordings can take several minutes to copy. Keep the source drive connected.</p>
    </Modal>
    <Modal open={asking} title="Save changes to this project?" onClose={() => answer('cancel')}
      footer={<div className="flex gap-2 justify-end">
        <Button variant="ghost" onClick={() => answer('discard')}>Discard changes</Button>
        <Button variant="secondary" onClick={() => answer('cancel')}>Cancel</Button>
        <Button onClick={() => answer('save')}>Save project</Button>
      </div>}>
      <p className="px-6 py-4 text-sm text-text-secondary">Discarding changes also removes the local recovery draft.</p>
    </Modal>
    {recovery && <Modal open disableClose title="Recover your last session?" onClose={() => {}}
      footer={<div className="flex flex-wrap gap-2 justify-end">
        <Button variant="ghost" onClick={() => void finishRecovery(false)}>Discard draft</Button>
        <Button variant="secondary" onClick={() => void finishRecovery(true)}>Save a copy</Button>
        <Button onClick={() => restore(recovery.json)}>Recover project</Button>
      </div>}>
      <div className="px-6 py-4 text-sm text-text-secondary space-y-2">
        <p className="text-text-primary break-words">{recovery.label}</p>
        <p>Recover the local draft as an unsaved project. If the original video is offline, save a copy to open later.</p>
      </div>
    </Modal>}
  </>
  return { save, collect, onReelDirty, confirmLeave, begin, suspend, dialogs, status, label: statusLabel[status] }
}
