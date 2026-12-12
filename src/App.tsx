import { useTeamProfileStore } from './stores/teamProfileStore'
import { restoreCoaching } from './utils/projectCoaching'
import { useWorkspaceStore, useLayout, type Panel, type Workspace, workspaces } from './stores/workspaceStore'
import { useToolStore } from './stores/toolStore'
import { bindingToString, useShortcutsStore } from './stores/shortcutsStore'
import { markMoment } from './components/Clips/markMoment'
import { TOOL_ACTION_MAP } from './hooks/useKeyboardShortcuts'
import { TOOL_GROUPS } from './components/Toolbar/toolGroups'
import FeedbackDialog from './components/Feedback/FeedbackDialog'
import Production from './components/Workspace/Production'
import Library from './components/Workspace/Library'
import InspectorDivider from './components/Workspace/InspectorDivider'
import CommandPalette, { type Command } from './components/Workspace/CommandPalette'
import { Search, Clapperboard, LibraryBig, MonitorPlay, PencilRuler, PanelRight } from 'lucide-react'
import { useGraphicsStore } from './stores/graphicsStore'
import { loadGraphicAssets } from './utils/graphicAssets'
import GraphicsPanel from './components/Graphics/GraphicsPanel'
import { Palette } from 'lucide-react'
import RecentProjects from './components/RecentProjects'
import { rememberProject } from './utils/recentProjects'
import { useProjectDraft } from './hooks/useProjectDraft'
import { useReelStore } from './stores/reelStore'
import CameraPanel from './components/CameraPanel'
import { useCameraStore } from './stores/cameraStore'
import { useState, useCallback, useEffect, useRef } from 'react'
import { Camera, Scan, Film, FolderOpen, Save, HelpCircle, X, Layers, PenTool, Users, Download, Scissors, Snowflake } from 'lucide-react'
import VideoPlayer from './components/VideoPlayer/VideoPlayer'
import DrawingToolbar from './components/Toolbar/DrawingToolbar'
import DrawingCanvas from './components/Canvas/DrawingCanvas'
import ShortcutsHelp from './components/ShortcutsHelp'
import ShortcutsEditor from './components/ShortcutsEditor'
import AnnotationTimeline from './components/Timeline/AnnotationTimeline'
import ExportDialog from './components/Export/ExportDialog'
import ExportClipsDialog from './components/Export/ExportClipsDialog'
import ReelDialog from './components/Export/ReelDialog'
import LayerPanel from './components/LayerPanel/LayerPanel'
import ClipPanel from './components/Clips/ClipPanel'
import UpdateBanner from './components/UpdateBanner'
import { Button, IconButton, Kbd, Select, ToastContainer, toast } from './components/ui'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { useAudienceStream } from './hooks/useAudienceStream'
import { useAppStore } from './stores/appStore'
import { useVideoStore } from './stores/videoStore'
import { useDrawingStore } from './stores/drawingStore'
import { finishCalloutEdit } from './components/Canvas/tools/calloutEdit'
import { useAudienceStore } from './stores/audienceStore'
import { useThemeStore, THEME_OPTIONS, type ThemeMode } from './stores/themeStore'
import { useClipStore } from './stores/clipStore'
import { useSpeedStore } from './stores/speedStore'
import { useVoiceStore } from './stores/voiceStore'
import { clearVoiceAudio, setVoiceAudio } from './voice/voiceAudio'
import { cancelVoiceRecording } from './voice/voiceRecording'
import { discardTake } from './voice/takeRecording'
import { decodeTakes, stopVoice } from './voice/voicePlayback'
import { clearTakeAudio } from './voice/takeAudio'
import { importProjectFromJSON, deserializeFabricObject, hasProjectContent, restoreVoiceClips } from './utils/projectSerializer'
import type { ProjectData } from './utils/projectSerializer'
import type { Annotation } from './stores/drawingStore'
import { ToolRegistry as _ToolRegistry } from './plugins/ToolRegistry'
export const toolRegistry = _ToolRegistry
import { fabric } from './lib/fabric'
import { applyDash } from './utils/lineDash'
import { prepareRebuiltObject } from './utils/calloutGeometry'


interface PendingProjectLoad {
  requestId: number
  filePath: string | null
  project: ProjectData
  annotations: Annotation[]
  portable: boolean
  relinked: boolean
  targetVideoSrc: string
}

function validLighting(value: Annotation['spotlightLighting']) {
  return value && [value.dim, value.glow].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ? value : undefined
}

function videoUrlForPath(filePath: string) {
  // Must match LOCAL_VIDEO_URL_BASE in electron/main.ts (standard scheme, fixed host).
  return `local-video://video/${encodeURIComponent(filePath)}`
}

function ThemePicker() {
  const { theme, setTheme } = useThemeStore()

  return (
    <Select
      value={theme}
      onChange={(e) => {
        setTheme(e.target.value as ThemeMode)
        e.currentTarget.blur()
      }}
      aria-label="Colour theme"
      title="Colour theme"
      className="!text-xs !py-1 !px-2 max-lg:w-20"
    >
      {THEME_OPTIONS.map(({ id, label }) => (
        <option key={id} value={id}>{label}</option>
      ))}
    </Select>
  )
}

function App() {
  const [videoSrc, setVideoSrc] = useState<string | null>(null)
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null)
  /** Counts video loads, so reloading the open file remounts the player and canvas like a new file. */
  const [videoLoadId, setVideoLoadId] = useState(0)
  /** The `videoKey` whose element has metadata, or null. */
  const [readyVideoKey, setReadyVideoKey] = useState<string | null>(null)
  const [pendingProjectLoad, setPendingProjectLoad] = useState<PendingProjectLoad | null>(null)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showShortcutsEditor, setShowShortcutsEditor] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [showExportClips, setShowExportClips] = useState(false)
  /** Tags to start the reel dialog from; null when it's closed. */
  const [reelDialogTags, setReelDialogTags] = useState<string[] | null>(null)
  const [exportSelection, setExportSelection] = useState<{ ids?: string[]; name?: string }>({})
  const [feedback, setFeedback] = useState(false)
  const [palette, setPalette] = useState(false)
  const { workspace, adjust, switchTo, reset } = useWorkspaceStore()
  const { panel, width } = useLayout()
  const setPanel = (panel: Panel | null) => adjust({ panel })
  const [focus, setFocus] = useState(false)
  const enterWorkspace = (next: Workspace) => {
    finishCalloutEdit()
    if (next === workspace) {
      const preferred = useWorkspaceStore.getInitialState().layouts[next].panel
      adjust({ panel: preferred })
    } else switchTo(next)
    setFocus(false)
  }
  const togglePanel = (next: Panel) => {
    setPanel(!focus && panel === next ? null : next)
    setFocus(false)
  }
  const [dragOver, setDragOver] = useState(false)

  const { recentFiles, addRecentFile, removeRecentFile } = useAppStore()
  const resetVideo = useVideoStore(state => state.reset)
  const setInPoint = useVideoStore(state => state.setInPoint)
  const setOutPoint = useVideoStore(state => state.setOutPoint)
  const { annotations, canvas, replaceAnnotations, isRestoring } = useDrawingStore()
  const { clips, setClips } = useClipStore()
  const hasCamera = useCameraStore(s => s.keys.length > 0)
  const speedRegionCount = useSpeedStore((state) => state.regions.length)
  const voiceClipCount = useVoiceStore((state) => state.clips.length)
  const { save: handleSaveProject, collect, onReelDirty, begin, suspend, confirmLeave, dialogs, status, label } = useProjectDraft()
  const hasTeam = useTeamProfileStore(s => !!s.active)
  const hasReels = useReelStore(state => state.reels.length > 0)
  const videoSrcRef = useRef<string | null>(null)
  const nextProjectRequestIdRef = useRef(0)
  const activeProjectRequestIdRef = useRef<number | null>(null)
  const consumedProjectRequestIdRef = useRef<number | null>(null)

  // Enable global keyboard shortcuts
  useKeyboardShortcuts()

  // Stream composited frames to audience window when open
  useAudienceStream({ videoElement, fabricCanvas: canvas })

  const loadVideo = useCallback(async (filePath: string, projectRequestId?: number, recovering = false): Promise<string | null> => {
    if (window.electronAPI) {
      const registerResult = await window.electronAPI.registerVideo(filePath)
      // A project load may have been superseded while we awaited registration.
      if (projectRequestId !== undefined && activeProjectRequestIdRef.current !== projectRequestId) {
        return null
      }
      if (!registerResult.success) {
        toast('error', `Cannot open video: ${registerResult.error}`)
        return null
      }
    }

    if (!recovering && !(await confirmLeave())) return null
    if (projectRequestId !== undefined && activeProjectRequestIdRef.current !== projectRequestId) return null
    suspend()
    // Opening media outside project loading supersedes any staged project.
    if (projectRequestId === undefined) {
      activeProjectRequestIdRef.current = null
      setPendingProjectLoad(null)
      // A freshly opened video (not a project load) starts with no clips;
      // a project load restores its own clips once it is hydrated below.
      useDrawingStore.getState().replaceAnnotations([])
      useReelStore.getState().load([])
      useClipStore.getState().setClips([])
      useCameraStore.getState().replaceAll([])
      restoreCoaching()
      useGraphicsStore.getState().load()
      useSpeedStore.getState().replaceAll([])
      stopVoice()
      cancelVoiceRecording()
      discardTake()
      useVoiceStore.getState().replaceAll([])
      useVoiceStore.getState().resetMixDefaults()
      clearVoiceAudio()
      clearTakeAudio()
      useDrawingStore.getState().clearHistory()
    }

    // Use custom protocol to serve local video files
    const videoUrl = videoUrlForPath(filePath)
    videoSrcRef.current = videoUrl
    setVideoSrc(videoUrl)
    setVideoLoadId((id) => id + 1)
    addRecentFile(filePath)
    resetVideo()
    setFeedback(false)
    setPalette(false)
    setExportSelection({})
    setReelDialogTags(null)
    setShowExport(false)
    setShowExportClips(false)
    if (projectRequestId === undefined) begin(filePath, null)
    // Frame stepping, nudges and timecode use the source's real frame rate.
    if (window.electronAPI) {
      void window.electronAPI.probeVideo(filePath).then((probe) => {
        if (videoSrcRef.current === videoUrl && !('error' in probe)) {
          useVideoStore.getState().setFps(probe.fps)
        }
      }).catch(() => { /* keep DEFAULT_FPS */ })
    }
    return videoUrl
  }, [addRecentFile, resetVideo, confirmLeave, suspend, begin])

  const handleOpenFile = useCallback(async () => {
    if (window.electronAPI) {
      try {
        const filePath = await window.electronAPI.openFile()
        if (filePath) {
          void loadVideo(filePath)
        }
      } catch (err) {
        console.error('Error opening file:', err)
      }
    }
  }, [loadVideo])

  const handleVideoRef = useCallback((video: HTMLVideoElement | null) => {
    setVideoElement(video)
  }, [])

  // A Fabric canvas must not be created until the current media element has
  // metadata. Otherwise it can inherit the previous video's dimensions (or a
  // zero-sized pre-metadata element) and project objects are scaled incorrectly.
  const videoKey = videoSrc ? `${videoSrc}#${videoLoadId}` : null
  const isVideoMetadataReady = videoKey !== null && readyVideoKey === videoKey
  useEffect(() => {
    setReadyVideoKey(null)
    if (!videoElement || !videoSrc) return

    const markReady = () => {
      if ((videoElement.dataset.source || videoElement.getAttribute('src')) === videoSrc && videoElement.readyState >= 1) {
        setReadyVideoKey(videoKey)
      }
    }

    videoElement.addEventListener('loadedmetadata', markReady)
    markReady()

    return () => videoElement.removeEventListener('loadedmetadata', markReady)
  }, [videoElement, videoSrc, videoKey])

  // Load a saved project or a local draft through the same hydration path.
  const handleLoadProject = useCallback(async (draftJSON?: string, recent?: string, previous = false) => {
    if (!window.electronAPI) return

    const requestId = ++nextProjectRequestIdRef.current
    activeProjectRequestIdRef.current = requestId
    // Supersede an older staged load without changing the current document.
    setPendingProjectLoad(null)

    try {
      if (recent && !(await window.electronAPI.openRecentProject(recent))) {
        if (activeProjectRequestIdRef.current === requestId) {
          activeProjectRequestIdRef.current = null
          toast('error', 'Project unavailable. Reconnect the drive or use Load Project to find it.')
        }
        return
      }
      const filePath = recent || (draftJSON === undefined ? await window.electronAPI.loadProject() : null)
      if (activeProjectRequestIdRef.current !== requestId) return
      if (!filePath && draftJSON === undefined) {
        activeProjectRequestIdRef.current = null
        return
      }
      const result = previous && filePath
        ? { success: true, content: await window.electronAPI.previousProject(filePath) }
        : filePath ? await window.electronAPI.readFile(filePath) : { success: true, content: draftJSON }
      if (activeProjectRequestIdRef.current !== requestId) return
      if (!result.success || !result.content) {
        activeProjectRequestIdRef.current = null
        toast('error', previous ? 'No earlier save is available on this computer' : 'Could not read the project')
        return
      }

      const project = importProjectFromJSON(result.content)
      // Build every detached object before switching media. A malformed
      // annotation therefore cannot leave the user on a half-loaded project.
      const restoredAnnotations: Annotation[] = []
      const images = await loadGraphicAssets(project.annotations.map(a => a.fabricData))
      if (activeProjectRequestIdRef.current !== requestId) return
      let skippedCount = 0
      for (const serializedAnn of project.annotations) {
        const object = deserializeFabricObject(fabric, serializedAnn.fabricData, images)
        if (!object) {
          skippedCount += 1
          continue
        }
        // The dash pattern is derived from the flag, not saved.
        if (serializedAnn.dashed) applyDash(object, serializedAnn.toolType, true)
        prepareRebuiltObject(object, serializedAnn.toolType)
        restoredAnnotations.push({
          id: serializedAnn.id,
          object,
          startTime: serializedAnn.startTime,
          endTime: serializedAnn.endTime,
          layer: serializedAnn.layer,
          toolType: serializedAnn.toolType,
          fadeIn: serializedAnn.fadeIn,
          fadeOut: serializedAnn.fadeOut,
          drawIn: serializedAnn.drawIn,
          revealDelay: serializedAnn.revealDelay,
          sequenceOrder: Number.isSafeInteger(serializedAnn.sequenceOrder) && serializedAnn.sequenceOrder! >= 0 ? serializedAnn.sequenceOrder : undefined,
          sequencePause: Number.isFinite(serializedAnn.sequencePause) && serializedAnn.sequencePause! >= 0 && serializedAnn.sequencePause! <= 10 ? serializedAnn.sequencePause : undefined,
          baseOpacity: typeof serializedAnn.baseOpacity === 'number' && serializedAnn.baseOpacity >= 0.1 && serializedAnn.baseOpacity <= 1
            ? serializedAnn.baseOpacity : undefined,
          pulse: serializedAnn.pulse === true,
          spotlightLighting: validLighting(serializedAnn.spotlightLighting),
          dashed: serializedAnn.dashed,
          freezeDuration: serializedAnn.freezeDuration,
          freezeAuto: serializedAnn.freezeAuto,
          name: serializedAnn.name,
        })
      }
      const portable = !!project.videoPath && !/[\\/]/.test(project.videoPath)
      let relinked = false
      if (project.videoPath && !(await window.electronAPI.registerVideo(project.videoPath)).success) {
        if (activeProjectRequestIdRef.current !== requestId) return
        const located = await window.electronAPI.locateVideo(filePath, project.videoPath, project.sourceDuration)
        if (activeProjectRequestIdRef.current !== requestId) return
        if (!located) { activeProjectRequestIdRef.current = null; return }
        relinked = /[\\/]/.test(project.videoPath) || located.split(/[\\/]/).pop() !== project.videoPath
        project.videoPath = located
      }
      if (!project.videoPath && videoSrcRef.current && !(await confirmLeave())) return
      if (activeProjectRequestIdRef.current !== requestId) return
      // Projects without a media path continue to use the current video, which
      // preserves compatibility with existing project files.
      const targetVideoSrc = project.videoPath
        ? await loadVideo(project.videoPath, requestId, draftJSON !== undefined)
        : videoSrcRef.current

      if (activeProjectRequestIdRef.current !== requestId) return
      if (!targetVideoSrc) {
        activeProjectRequestIdRef.current = null
        if (!project.videoPath) toast('error', 'This project does not reference a video')
        return
      }

      suspend()
      if (skippedCount > 0) {
        toast('error', `${skippedCount} ${skippedCount === 1 ? 'drawing' : 'drawings'} could not be loaded`)
      }

      // Commit only after the target video's metadata and its own Fabric canvas
      // are ready. Until then the existing document remains untouched.
      setPendingProjectLoad({
        requestId,
        filePath: previous ? null : filePath,
        portable,
        relinked,
        project,
        annotations: restoredAnnotations,
        targetVideoSrc,
      })
    } catch {
      if (activeProjectRequestIdRef.current === requestId) {
        activeProjectRequestIdRef.current = null
        toast('error', 'Error loading project')
      }
    }
  }, [loadVideo, confirmLeave, suspend])

  // Consume a staged project exactly once. Source checks and the live-canvas
  // identity check prevent a late metadata event from hydrating an old video.
  useEffect(() => {
    if (!pendingProjectLoad) return

    const { requestId, filePath, project, annotations: restoredAnnotations, targetVideoSrc } = pendingProjectLoad
    if (activeProjectRequestIdRef.current !== requestId) return
    if (consumedProjectRequestIdRef.current === requestId) return
    if (videoSrc !== targetVideoSrc) return
    if (!videoElement || (videoElement.dataset.source || videoElement.getAttribute('src')) !== targetVideoSrc) return
    if (!isVideoMetadataReady || videoElement.readyState < 1) return
    if (!canvas || useDrawingStore.getState().canvas !== canvas || isRestoring) return

    consumedProjectRequestIdRef.current = requestId

    try {
      replaceAnnotations(restoredAnnotations)
      setInPoint(project.inPoint ?? null)
      setOutPoint(project.outPoint ?? null)
      setClips(project.clips ?? [])
      useCameraStore.getState().replaceAll(project.camera ?? [])
      restoreCoaching(project)
      useGraphicsStore.getState().load(project.graphics ?? project.teamProfile?.graphics)
      useSpeedStore.getState().replaceAll(project.speedRegions ?? [])
      const voice = restoreVoiceClips(project.voiceClips, project.voiceRecordings)
      stopVoice()
      cancelVoiceRecording()
      discardTake()
      clearVoiceAudio()
      clearTakeAudio()
      voice.audio.forEach((blob, id) => setVoiceAudio(id, blob))
      useVoiceStore.getState().replaceAll(voice.clips)
      if (project.audioMix) {
        const { game, narration, duck } = project.audioMix
        useVoiceStore.setState({ mixLevels: { game, narration }, duck })
      } else useVoiceStore.getState().resetMixDefaults()
      decodeTakes(voice.clips)
      useReelStore.getState().load(project.reels ?? [])
      begin(project.videoPath || decodeURIComponent(targetVideoSrc.slice(targetVideoSrc.lastIndexOf('/') + 1)), filePath, !filePath || pendingProjectLoad.relinked, pendingProjectLoad.portable)
      if (filePath) {
        if (videoElement.readyState >= 2) void rememberProject(filePath, videoElement)
        else videoElement.addEventListener('loadeddata', () => void rememberProject(filePath, videoElement), { once: true })
      }
      activeProjectRequestIdRef.current = null
      setPendingProjectLoad((pending) => pending?.requestId === requestId ? null : pending)
      toast('success', pendingProjectLoad.relinked ? 'Video relinked. Save the project to keep the new location.' : filePath ? 'Project loaded' : 'Recovered as an unsaved project')
    } catch (err) {
      console.error('Error hydrating project:', err)
      activeProjectRequestIdRef.current = null
      setPendingProjectLoad((pending) => pending?.requestId === requestId ? null : pending)
      toast('error', 'Error loading project')
    }
  }, [
    begin,
    pendingProjectLoad,
    videoSrc,
    videoElement,
    isVideoMetadataReady,
    canvas,
    isRestoring,
    replaceAnnotations,
    setInPoint,
    setOutPoint,
    setClips,
  ])

  // Handle drag and drop (works without electronAPI)
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)

    const files = e.dataTransfer.files
    if (files.length > 0) {
      const file = files[0]
      const filePath = window.electronAPI?.getPathForFile(file) ?? null

      // Check if it's a video file
      if (file.type.startsWith('video/') || /\.(mp4|avi|mov|mkv|webm)$/i.test(file.name)) {
        // In Electron, files have a path property
        if (filePath) {
          void loadVideo(filePath)
        } else {
          if (window.electronAPI) return
          // Fallback: create object URL
          const url = URL.createObjectURL(file)
          activeProjectRequestIdRef.current = null
          setPendingProjectLoad(null)
          videoSrcRef.current = url
          setVideoSrc(url)
          setVideoLoadId((id) => id + 1)
          resetVideo()
        }
      }
    }
  }, [loadVideo, resetVideo])

  // Refs to hold the latest callback versions so IPC listeners are never stale
  const loadVideoRef = useRef(loadVideo)
  const handleSaveProjectRef = useRef(handleSaveProject)
  const handleLoadProjectRef = useRef(handleLoadProject)
  useEffect(() => { loadVideoRef.current = loadVideo }, [loadVideo])
  useEffect(() => { handleSaveProjectRef.current = handleSaveProject }, [handleSaveProject])
  useEffect(() => { handleLoadProjectRef.current = handleLoadProject }, [handleLoadProject])

  useEffect(() => window.electronAPI?.onProjectAction(action => {
    if (action === 'collect') collect()
    else void handleLoadProjectRef.current(undefined, undefined, true)
  }), [collect])

  // Listen for menu events from Electron - register once, delegate through refs
  useEffect(() => {
    if (window.electronAPI) {
      window.electronAPI.onFileOpened((filePath) => {
        void loadVideoRef.current(filePath)
      })

      window.electronAPI.onExportClip(() => {
        finishCalloutEdit()
        setShowExport(true)
      })

      window.electronAPI.onShowShortcuts(() => {
        setShowShortcuts(true)
      })

      window.electronAPI.onSaveProject(() => {
        handleSaveProjectRef.current()
      })

      window.electronAPI.onLoadProject(() => {
        handleLoadProjectRef.current()
      })

      window.electronAPI.onAudienceReady(() => {
        useAudienceStore.getState().setAudienceOpen(true)
      })

      window.electronAPI.onAudienceClosed(() => {
        useAudienceStore.getState().setAudienceOpen(false)
      })

      return () => {
        window.electronAPI.removeFileOpenedListener()
        window.electronAPI.removeExportClipListener()
        window.electronAPI.removeShowShortcutsListener()
        window.electronAPI.removeSaveProjectListener()
        window.electronAPI.removeLoadProjectListener()
        window.electronAPI.removeAudienceReadyListener()
        window.electronAPI.removeAudienceClosedListener()
      }
    }
  }, [])

  useEffect(() => {
    const revealTimeline = () => setFocus(false)
    window.addEventListener('timeline-command', revealTimeline)
    return () => window.removeEventListener('timeline-command', revealTimeline)
  }, [])

  // Toggle shortcuts help with ? key
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (document.querySelector('[role="dialog"]')) return
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' &&
        !useShortcutsStore.getState().getActionForKey('k', true, false, false)) {
        e.preventDefault()
        setPalette(true)
        return
      }
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || Boolean(target?.isContentEditable)
      if (!typing && (e.key === '?' || (e.key === '/' && e.shiftKey))) {
        setShowShortcuts((prev) => !prev)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  const isCurrentVideoReady = Boolean(
    videoElement &&
    videoSrc &&
    (videoElement.dataset.source || videoElement.getAttribute('src')) === videoSrc &&
    isVideoMetadataReady
  )

  const closeInspector = () => setPanel(null)
  const openClips = (ids?: string[]) => {
    finishCalloutEdit()
    setExportSelection({ ids })
    setShowExportClips(true)
  }
  const openReel = (tags: string[] = [], ids?: string[], name?: string) => {
    finishCalloutEdit()
    setExportSelection({ ids, name })
    setReelDialogTags(tags)
  }
  const openRange = () => { finishCalloutEdit(); setShowExport(true) }
  const openFeedback = () => {
    finishCalloutEdit()
    videoElement?.pause()
    setFeedback(true)
  }
  const openPanel = (panel: Panel) => { setFocus(false); setPanel(panel) }
  const panelLinks = [
    { id: 'clips', name: 'Clips', icon: Scissors },
    { id: 'graphics', name: 'Graphics', icon: Palette },
    { id: 'layers', name: 'Layers', icon: Layers },
    { id: 'camera', name: 'Camera', icon: Camera },
  ] as const
  const mainPanel = useWorkspaceStore.getInitialState().layouts[workspace].panel!
  const commands: Command[] = [
    { label: 'Open video', category: 'File', run: handleOpenFile },
    { label: 'Load project', category: 'File', run: () => void handleLoadProject() },
    { label: 'Keyboard shortcuts', category: 'Help', run: () => setShowShortcuts(true) },
    { label: 'User guide', category: 'Help', run: () => window.electronAPI?.showUserGuide() },
  ]
  if (palette && videoSrc) {
    for (const name of workspaces) commands.push({ label: name, category: 'Workspace', run: () => enterWorkspace(name) })
    for (const link of panelLinks) commands.push({ label: link.name, category: 'Inspector', run: () => openPanel(link.id) })
    commands.push(
      { label: 'Save project', category: 'File', run: handleSaveProject },
      { label: 'Collect project', category: 'File', run: collect },
      { label: 'Mark moment', category: 'Review', run: markMoment },
      { label: 'Undo', category: 'Editing', run: () => useDrawingStore.getState().undo() },
      { label: 'Redo', category: 'Editing', run: () => useDrawingStore.getState().redo() },
      { label: 'Play or pause', category: 'Playback', run: () => useVideoStore.getState().togglePlay() },
      { label: 'Reset workspace layout', category: workspace, run: () => { reset(); setFocus(false) } },
      { label: focus ? 'Exit focus' : 'Focus', category: workspace, run: () => setFocus(!focus) },
      { label: 'Team profiles', category: 'Library', run: () => { switchTo('Library'); openPanel('library') } },
      { label: 'Export MP4 or GIF', category: 'Produce', run: openRange },
    )
    if (clips.length) commands.push(
      { label: 'Player feedback', category: 'Produce', run: openFeedback },
      { label: 'Reel builder', category: 'Produce', run: openReel },
      { label: 'Export clips', category: 'Produce', run: openClips },
    )
    for (const item of useShortcutsStore.getState().shortcuts) {
      const tool = TOOL_ACTION_MAP[item.action]
      const shortcut = bindingToString(item.binding)
      if (tool) {
        const entry = TOOL_GROUPS.flatMap(group => group.tools).find(t => t.tool === tool)
        if (entry) commands.push({ label: entry.label, category: 'Drawing tools', tool, shortcut, run: () => useToolStore.getState().setCurrentTool(tool) })
      } else if (item.action.startsWith('timeline.')) {
        commands.push({ label: item.label, category: 'Timeline', shortcut, run: () =>
          window.dispatchEvent(new CustomEvent('timeline-command', { detail: item.action.slice(9) })) })
      }
    }
  }
  const workspaceIcons = { Review: MonitorPlay, Teach: PencilRuler, Produce: Clapperboard, Library: LibraryBig }
  const inspector = focus ? null : panel
  return (
    <div
      className="h-screen flex flex-col bg-surface-base"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag overlay */}
      {dragOver && (
        <div className="fixed inset-0 bg-accent/20 border-2 border-dashed border-accent z-50 flex items-center justify-center pointer-events-none">
          <div className="text-text-primary text-2xl font-bold">Drop video file here</div>
        </div>
      )}
      {/* Header */}
      <header className="chrome bg-surface-elevated border-b border-border-subtle shadow-sm">
        <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-5 h-5 text-accent shrink-0" />
          <span className="text-sm font-semibold text-text-primary whitespace-nowrap max-lg:hidden">Replay Studio</span>
        </div>
        {videoSrc && <nav aria-label="Workspace" className="flex items-center rounded-lg bg-surface-sunken p-1 gap-0.5">
          {workspaces.map(name => {
            const Icon = workspaceIcons[name]
            return <Button key={name} size="sm" aria-pressed={workspace === name} variant={workspace === name ? 'primary' : 'ghost'}
              className="!py-1.5 max-lg:!px-2" onClick={() => enterWorkspace(name)}>
              <Icon size={15} className="max-lg:hidden" />{name}
            </Button>
          })}
        </nav>}
        <div className="flex items-center gap-1.5 shrink-0">
          {label && <span className={`hidden xl:block text-xs ${status === 'failed' ? 'text-error' : 'text-text-tertiary'}`}>{label}</span>}
          <IconButton size="sm" aria-label="Find a command" title="Find a command (Ctrl or ⌘ + K)" onClick={() => setPalette(true)}><Search size={16} /></IconButton>
          {/* Project save/load */}
          <IconButton
            onClick={() => void handleLoadProject()}
            title="Load Project (Ctrl+Shift+O)"
          >
            <FolderOpen className="w-4 h-4" />
          </IconButton>
          {(hasTeam || hasCamera || hasReels || status !== 'clean' || hasProjectContent({ annotations: annotations.length, speedRegions: speedRegionCount, clips: clips.length, voiceClips: voiceClipCount })) && (
            <IconButton
              onClick={handleSaveProject}
              title={label ? 'Save Project (Ctrl+S) · ' + label : 'Save Project (Ctrl+S)'}
              className="relative"
            >
              <Save className="w-4 h-4" />
              {label && <span aria-label={label} role="status" className={`absolute top-1 right-1 h-2 w-2 rounded-full ${status === 'failed' ? 'bg-error' : 'bg-warning'}`} />}
            </IconButton>
          )}
          <div className="w-px h-5 bg-border-subtle mx-0.5" />
          {videoSrc && (
            <>
              <Button
                onClick={openRange}
                size="sm"
              >
                Export
              </Button>
            </>
          )}
          <ThemePicker />
          <IconButton
            onClick={() => setShowShortcuts(true)}
            title="Keyboard Shortcuts (?)"
          >
            <HelpCircle className="w-4 h-4" />
          </IconButton>
          <Button onClick={handleOpenFile} size="sm" variant={videoSrc ? "secondary" : "primary"}>
            Open Video
          </Button>
        </div>
        </div>
        {videoSrc && !focus && <div className="flex gap-2 items-center px-3 py-1 border-t border-border-subtle">
          <span className="flex-1 min-w-0 truncate text-xs text-text-secondary">
            {decodeURIComponent(videoSrc.slice(videoSrc.lastIndexOf('/') + 1)).split(/[\\/]/).pop()}
          </span>
          <nav aria-label="Inspectors" className="flex gap-0.5">
            {panelLinks.map(({ id, name, icon: Icon }) =>
              <Button key={id} size="sm" variant={panel === id ? 'secondary' : 'ghost'} aria-pressed={panel === id}
                aria-label={name} onClick={() => togglePanel(id)}>
                <Icon size={14} />{name}{id === 'clips' && clips.length ? ' ' + clips.length : ''}
              </Button>)}
            {(workspace === 'Produce' || workspace === 'Library') &&
              <Button size="sm" variant={panel === mainPanel ? 'secondary' : 'ghost'} aria-pressed={panel === mainPanel} onClick={() => togglePanel(mainPanel)}>
                <PanelRight size={14} />{workspace === 'Produce' ? 'Outputs' : 'Teams & games'}
              </Button>}
          </nav>
          <Button size="sm" variant="ghost" onClick={() => setFocus(true)}><Scan size={14} /> Focus</Button>
        </div>}
        {videoSrc && focus && <Button className="absolute right-4 top-16 z-30" size="sm" variant="secondary" onClick={() => setFocus(false)}>Exit focus</Button>}
      </header>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {videoSrc ? (
          <>
            <div className="flex-1 flex min-h-0 relative" style={{ '--inspector-width': width + 'px' } as React.CSSProperties}>
              <DrawingToolbar />
              <div className="flex-1 flex flex-col min-h-0 min-w-0">
                <div className="video-container flex-1 flex flex-col min-h-0 relative">
                  <VideoPlayer key={`player:${videoKey}`} src={videoSrc}
                    sourcePath={videoSrc.startsWith('local-video://video/') ? decodeURIComponent(videoSrc.slice('local-video://video/'.length)) : undefined}
                    onVideoRef={handleVideoRef}>
                    {videoElement && isCurrentVideoReady && (
                      <DrawingCanvas videoElement={videoElement} />
                    )}
                  </VideoPlayer>
                </div>
              </div>
              {inspector && <InspectorDivider />}
              <div className={inspector ? 'workspace-inspector' : 'hidden'}>
                <aside aria-label="Clip inspector" className={inspector === 'clips' ? 'editor-inspector' : 'hidden'}>
                  <ClipPanel key={videoKey} videoSrc={videoSrc} isOpen active={inspector === 'clips'}
                    onToggle={closeInspector} onExportClips={openClips} onExportReel={openReel} />
                </aside>
                {inspector === 'graphics' && <aside aria-label="Graphics inspector" className="editor-inspector">
                  <GraphicsPanel key={videoKey} close={closeInspector} />
                </aside>}
                {inspector === 'camera' && <aside aria-label="Camera inspector" className="editor-inspector">
                  <CameraPanel key={videoKey} close={closeInspector} />
                </aside>}
                <aside aria-label="Layer inspector" className={inspector === 'layers' ? 'editor-inspector' : 'hidden'}>
                  <LayerPanel isOpen onToggle={closeInspector} />
                </aside>
                {inspector === 'production' && <aside aria-label="Production inspector" className="editor-inspector">
                  <Production close={closeInspector} feedback={openFeedback} clips={openClips} reel={openReel} range={openRange}
                    review={() => { switchTo('Review'); openPanel('clips') }} />
                </aside>}
                {inspector === 'library' && <aside aria-label="Library inspector" className="editor-inspector">
                  <Library key={videoKey} close={closeInspector} collect={collect} game={file => void loadVideo(file)}
                    open={file => void handleLoadProject(undefined, file)} />
                </aside>}
              </div>
            </div>
            <div className={focus ? 'hidden' : 'shrink-0 max-h-[42vh] overflow-y-auto'}>
              <AnnotationTimeline key={videoKey} inspecting={inspector === 'graphics'} />
            </div>
          </>
        ) : (
            <div className="flex-1 min-h-0 overflow-y-auto flex flex-col items-center py-8">
              <div className="text-center max-w-lg w-full px-4 my-auto">
                <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-surface-elevated border border-border-subtle flex items-center justify-center">
                  <Film className="w-8 h-8 text-text-tertiary" />
                </div>
                <h2 className="text-xl font-medium text-text-primary mb-2">
                  Replay Studio
                </h2>
                <p className="text-text-tertiary mb-6">
                  Drag and drop a video file, or click Open to start
                </p>
                <Button onClick={handleOpenFile} size="lg">
                  Open Video File
                </Button>

                <RecentProjects open={file => void handleLoadProject(undefined, file)} />
                {/* Feature cards */}
                <div className="grid grid-cols-2 gap-3 mt-8">
                  {[
                    { icon: PenTool, title: 'Draw & Annotate', desc: 'Freehand, arrows, shapes, and text overlays' },
                    { icon: Users, title: 'Highlight Players', desc: 'Spotlight and magnifier to focus attention' },
                    { icon: Download, title: 'Export Clips', desc: 'Mark clips across a game; export each with drawings burned in' },
                    { icon: Snowflake, title: 'Freeze & Slow-Mo', desc: 'Hold on key moments, step frame by frame' },
                  ].map(({ icon: Icon, title, desc }) => (
                    <div
                      key={title}
                      className="flex items-start gap-3 p-3 bg-surface-elevated border border-border-subtle rounded-lg text-left"
                    >
                      <div className="p-2 rounded-lg bg-accent/10 text-accent flex-shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-medium text-text-primary">{title}</div>
                        <div className="text-xs text-text-tertiary mt-0.5">{desc}</div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Recent files */}
                {recentFiles.length > 0 && (
                  <div className="mt-8">
                    <h3 className="text-sm font-medium text-text-tertiary mb-3">Recent Files</h3>
                    <div className="space-y-1">
                      {recentFiles.slice(0, 5).map((file) => (
                        <div
                          key={file.path}
                          className="flex items-center gap-2 px-3 py-2 bg-surface-elevated hover:bg-surface-sunken border border-border-subtle rounded-lg cursor-pointer group transition-colors"
                          onClick={() => {
                            void loadVideo(file.path)
                          }}
                        >
                          <Film className="w-4 h-4 text-text-disabled flex-shrink-0" />
                          <span className="text-sm text-text-secondary truncate flex-1 text-left">{file.name}</span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              removeRecentFile(file.path)
                            }}
                            className="p-1 opacity-0 group-hover:opacity-100 hover:bg-error-subtle rounded text-text-tertiary hover:text-error transition-all"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-text-disabled text-sm mt-6">
                  Press <Kbd>?</Kbd> for keyboard shortcuts
                </p>
              </div>
            </div>
          )}
      </div>

      {/* Modals */}
      {palette && <CommandPalette commands={commands} close={() => setPalette(false)} />}
      {feedback && videoSrc && <FeedbackDialog videoSrc={videoSrc} onClose={() => setFeedback(false)} />}
      {showShortcuts && (
        <ShortcutsHelp
          onClose={() => setShowShortcuts(false)}
          onOpenEditor={() => {
            setShowShortcuts(false)
            setShowShortcutsEditor(true)
          }}
        />
      )}
      {showShortcutsEditor && (
        <ShortcutsEditor onClose={() => setShowShortcutsEditor(false)} />
      )}
      {showExport && videoSrc && (
        <ExportDialog onClose={() => setShowExport(false)} videoSrc={videoSrc} />
      )}
      {showExportClips && videoSrc && (
        <ExportClipsDialog initialClipIds={exportSelection.ids} onClose={() => setShowExportClips(false)} videoSrc={videoSrc} />
      )}
      {reelDialogTags && videoSrc && (
        <ReelDialog initialClipIds={exportSelection.ids} initialCollectionName={exportSelection.name} onDirtyChange={onReelDirty} onClose={() => setReelDialogTags(null)} videoSrc={videoSrc} initialTags={reelDialogTags} />
      )}

      {dialogs(handleLoadProject)}
      <ToastContainer />
      <UpdateBanner />
    </div>
  )
}

export default App
