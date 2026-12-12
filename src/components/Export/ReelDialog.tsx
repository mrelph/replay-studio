import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { AlertTriangle, FolderOpen, Loader2, Save, Trash2 } from 'lucide-react'
import { useClipStore } from '@/stores/clipStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { useAppStore } from '@/stores/appStore'
import { useClipPrefsStore } from '@/stores/clipPrefsStore'
import { reelNameError, useReelStore, type NamedReel, type ReelOptions } from '@/stores/reelStore'
import { Modal, Button, Select } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { buildOutputTimeline, exportSpeedSteps } from '@/export/outputTimeline'
import { buildReelBaseName, buildReelPlan, clampCardSeconds, defaultReelName, MAX_CARD_SECONDS, MIN_CARD_SECONDS } from '@/export/reelPlan'
import { renderReel, type ReelClipOutcome, type ReelProgress } from '@/export/reelRenderer'
import { withVoiceFreezes } from '@/export/voiceMix'
import { clipMatchesTags, individualBaseNames, moveInOrder, reelProgressLabel } from '@/export/reelSelection'
import { saveEditableCopy as saveEditableCopyFiles } from '@/export/saveEditableCopy'
import { buildClipsCsv, type ClipCsvRow } from '@/export/clipsCsv'
import { formatTimelineTime } from '@/utils/timelineViewport'
import type { Clip, ClipExportQuality } from '@/types/clip'
import { useVideoProbe } from './useVideoProbe'
import { useExportFolder } from './useExportFolder'
import ExportFolderRow from './ExportFolderRow'
import ReelPreview from './ReelPreview'
import ReelSequence from './ReelSequence'
import { exportBlockedByTake } from '@/voice/takeRecording'

export interface ReelDialogProps {
  onClose: () => void
  /** The loaded video's local-video:// URL. */
  videoSrc: string
  /** The Clips panel's active tag filter, used as the starting selection. */
  initialTags: string[]
  /** Exact starting selection from the library search or tag filter. */
  initialClipIds?: string[]
  initialCollectionName?: string
  /** Lets the editor protect modal edits during project or window changes. */
  onDirtyChange?: (dirty: boolean) => void
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'exporting'; progress: ReelProgress | null }
  | { kind: 'done'; outputPath: string }
  | { kind: 'failed'; message: string }
  | { kind: 'cancelled' }

function baseName(filePath: string | null): string | null {
  return filePath ? filePath.split(/[\\/]/).pop() ?? null : null
}

interface ReelDraft {
  name: string | null
  clipIds: string[]
  options: ReelOptions
}

function newDraft(clips: Clip[], initialTags: string[], initialClipIds?: string[]): ReelDraft {
  const tags = new Set(initialTags.map((tag) => tag.toLowerCase()))
  const ids = initialClipIds ? new Set(initialClipIds) : null
  const prefs = useClipPrefsStore.getState()
  return {
    name: null,
    clipIds: clips.filter((clip) => ids ? ids.has(clip.id) : tags.size === 0 || clipMatchesTags(clip, tags)).map((clip) => clip.id),
    options: {
      titleCards: prefs.reelTitleCards,
      cardSeconds: prefs.reelCardSeconds,
      saveIndividual: prefs.reelSaveIndividual,
      saveEditable: true,
      quality: 'high',
    },
  }
}

function rememberReelOptions({ titleCards, cardSeconds, saveIndividual }: ReelOptions) {
  useClipPrefsStore.setState({ reelTitleCards: titleCards, reelCardSeconds: cardSeconds, reelSaveIndividual: saveIndividual })
}

function hasChanges(draft: ReelDraft, baseline: ReelDraft, defaultName: string) {
  if ((draft.name ?? defaultName) !== (baseline.name ?? defaultName)) return true
  if (draft.clipIds.length !== baseline.clipIds.length || draft.clipIds.some((id, i) => baseline.clipIds[i] !== id)) return true
  const keys = Object.keys(draft.options) as (keyof ReelOptions)[]
  return keys.some((key) => draft.options[key] !== baseline.options[key])
}

export default function ReelDialog({ onClose, videoSrc, initialTags, initialClipIds, initialCollectionName, onDirtyChange }: ReelDialogProps) {
  const clips = useClipStore((s) => s.clips)
  const annotations = useDrawingStore((s) => s.annotations)
  const speedRegions = useSpeedStore((s) => s.regions)
  const voiceClips = useVoiceStore((s) => s.clips)
  const voiceDuck = useVoiceStore((s) => s.duck)
  const audioMix = useVoiceStore((s) => s.mixLevels)
  const { sourcePath, probe, error: probeError, loading: loadingProbe } = useVideoProbe(videoSrc)
  const reels = useReelStore((s) => s.reels)
  const saveReel = useReelStore((s) => s.save)
  const removeReel = useReelStore((s) => s.remove)
  const [tagKeys, setTagKeys] = useState<Set<string>>(() => new Set())
  const [selectedId, setSelectedId] = useState<string>()
  const [baseline, setBaseline] = useState(() => newDraft(clips, initialTags, initialClipIds))
  const [draft, setDraft] = useState(baseline)
  const [activeClipId, setActiveClipId] = useState<string | null>(null)
  const [previewRendering, setPreviewRendering] = useState(false)
  const [pendingAction, setPendingAction] = useState<'close' | 'delete' | null>(null)
  const { titleCards, cardSeconds, saveIndividual, saveEditable, quality } = draft.options
  const { folder, needsFolder, changeFolder, resolveFolderForExport } = useExportFolder()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [kept, setKept] = useState<Record<string, ReelClipOutcome | 'saving-copy'>>({})
  const [lowSpace, setLowSpace] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const hasElectron = typeof window !== 'undefined' && !!window.electronAPI
  const exporting = phase.kind === 'exporting'
  const rendering = exporting || previewRendering

  useEffect(() => () => abortRef.current?.abort(), [])

  // Recording is refused while this is set; the effect's cleanup also covers an unmount mid-export.
  useEffect(() => {
    if (!rendering) return
    useAppStore.getState().setExportRunning(true)
    return () => useAppStore.getState().setExportRunning(false)
  }, [rendering])

  const allTags = useMemo(() => {
    const byKey = new Map<string, string>()
    for (const clip of clips) for (const tag of clip.tags) if (!byKey.has(tag.toLowerCase())) byKey.set(tag.toLowerCase(), tag)
    return Array.from(byKey.values())
  }, [clips])

  const defaultName = defaultReelName(initialCollectionName ? [initialCollectionName] : initialTags, baseName(sourcePath))
  const effectiveName = draft.name ?? defaultName
  const dirty = hasChanges(draft, baseline, defaultName)
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const nameError = reelNameError(effectiveName, reels, selectedId)
  const clipById = useMemo(() => new Map(clips.map((clip) => [clip.id, clip])), [clips])
  const inReel = useMemo(() => draft.clipIds.flatMap((id) => {
    const clip = clipById.get(id)
    return clip ? [clip] : []
  }), [draft.clipIds, clipById])
  const speedSteps = useMemo(() => (probe ? exportSpeedSteps(speedRegions, probe) : undefined), [probe, speedRegions])
  const frozenAnnotations = useMemo(() => (probe ? withVoiceFreezes(annotations, voiceClips, probe.fps) : annotations), [probe, annotations, voiceClips])
  const plan = useMemo(() => {
    if (!probe || inReel.length === 0) return null
    return buildReelPlan(inReel, frozenAnnotations, probe.fps, { titleCards, cardSeconds }, speedSteps, probe.fps)
  }, [probe, inReel, frozenAnnotations, titleCards, cardSeconds, speedSteps])

  const toggleTag = (tag: string) => setTagKeys((previous) => {
    const next = new Set(previous)
    const key = tag.toLowerCase()
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const selectReel = (reel?: NamedReel) => {
    const next = reel ?? newDraft(clips, initialTags, initialClipIds)
    setSelectedId(reel?.id)
    setBaseline(next)
    setDraft(next)
    setTagKeys(new Set())
    setActiveClipId(null)
    setPendingAction(null)
    setPhase({ kind: 'idle' })
    setLowSpace(null)
    setKept({})
  }

  const changeOptions = (patch: Partial<ReelOptions>) => {
    setDraft((previous) => ({ ...previous, options: { ...previous.options, ...patch } }))
  }

  const handleSave = () => {
    const result = saveReel({ name: effectiveName, clipIds: inReel.map((clip) => clip.id), options: draft.options }, selectedId)
    if ('error' in result) {
      toast('error', result.error)
      return
    }
    if (!selectedId) rememberReelOptions(result.reel.options)
    setSelectedId(result.reel.id)
    setBaseline(result.reel)
    setDraft({ name: result.reel.name, clipIds: missingClipCount ? result.reel.clipIds : draft.clipIds, options: draft.options })
    setPendingAction(null)
    toast('success', `Saved reel “${result.reel.name}” in this project`)
    if (pendingAction === 'close') onClose()
  }

  const requestClose = () => {
    if (dirty) setPendingAction('close')
    else onClose()
  }

  const canExport = hasElectron && !!probe && !!sourcePath && !!folder && !!plan && !exporting && !previewRendering

  const handleExport = useCallback(async () => {
    if (!probe || !sourcePath || !folder || !plan || abortRef.current || previewRendering || exportBlockedByTake()) return
    const controller = new AbortController()
    abortRef.current = controller
    setLowSpace(null)
    setKept({})
    setPhase({ kind: 'exporting', progress: null })
    let exportFolder: string | null
    try {
      exportFolder = await resolveFolderForExport()
    } catch (error) {
      abortRef.current = null
      setPhase({ kind: 'failed', message: error instanceof Error ? error.message : 'Could not open the export folder.' })
      return
    }
    if (!exportFolder || controller.signal.aborted) {
      abortRef.current = null
      setPhase({ kind: controller.signal.aborted ? 'cancelled' : 'idle' })
      return
    }
    if (!selectedId) rememberReelOptions(draft.options)

    const outputPath = `${exportFolder}/${buildReelBaseName(effectiveName)}.mp4`
    const baseNames = saveIndividual ? individualBaseNames(inReel) : null
    const keptClipPaths = baseNames
      ? Object.fromEntries(Object.entries(baseNames).map(([id, base]) => [id, `${exportFolder}/${base}.mp4`]))
      : null

    const result = await renderReel({
      plan,
      probe,
      annotations,
      speedRegions,
      voiceClips,
      voiceDuck,
      audioMix,
      quality,
      sourcePath,
      outputPath,
      keptClipPaths,
      onProgress: (progress) => setPhase({ kind: 'exporting', progress }),
      onLowSpace: (free, needed) =>
        setLowSpace(
          `Temporary space may run short: about ${Math.round(free / 1e9)} GB free, roughly ${Math.ceil(needed / 1e9)} GB wanted.`
        ),
      signal: controller.signal,
    })
    abortRef.current = null

    // Individually saved clips: editable copies, then clips.csv, as in Export Clips.
    const outcomes: Record<string, ReelClipOutcome> = { ...result.keptClips }
    setKept(outcomes)
    if (baseNames) {
      if (saveEditable) {
        for (const clip of inReel) {
          if (outcomes[clip.id] !== 'exported') continue
          setKept((k) => ({ ...k, [clip.id]: 'saving-copy' }))
          const copy = await saveEditableCopyFiles({
            clip, annotations, sourcePath, folder: exportFolder, baseName: baseNames[clip.id], quality, fps: probe.fps,
          })
          outcomes[clip.id] = copy.success ? 'exported' : 'failed'
          setKept((k) => ({ ...k, [clip.id]: outcomes[clip.id] }))
        }
      }
      const rows: ClipCsvRow[] = inReel.map((clip, i) => ({
        number: i + 1,
        name: clip.name,
        start: clip.start,
        end: clip.end,
        tags: clip.tags,
        notes: clip.notes,
        file: `${baseNames[clip.id]}.mp4`,
        status: outcomes[clip.id] ?? 'cancelled',
      }))
      const csv = await window.electronAPI.writeFile(`${exportFolder}/clips.csv`, buildClipsCsv(rows))
      if (!csv.success) toast('error', `Couldn't write clips.csv: ${csv.error || 'unknown error'}`)
    }

    if (result.success) {
      setPhase({ kind: 'done', outputPath })
      toast('success', `Reel saved: ${baseName(outputPath)}`)
    } else if (result.error === 'Cancelled') {
      setPhase({ kind: 'cancelled' })
      toast('info', 'Reel export cancelled')
    } else {
      setPhase({ kind: 'failed', message: result.error || 'Reel export failed' })
      toast('error', 'Reel export failed')
    }
  }, [probe, sourcePath, folder, resolveFolderForExport, plan, effectiveName, saveIndividual, inReel, annotations, speedRegions, voiceClips, voiceDuck, audioMix, quality, saveEditable, previewRendering, selectedId, draft.options])

  const percent = phase.kind === 'exporting' ? phase.progress?.percent ?? 0 : 0
  const missingClipCount = draft.clipIds.length - inReel.length
  const canSave = !rendering && !nameError && (!selectedId || dirty || missingClipCount > 0)
  const optionsDisabled = exporting
  const inputClass = 'h-9 min-w-0 rounded-md border border-border bg-surface-sunken px-3 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-50'
  const checkboxClass = 'h-4 w-4 shrink-0 accent-accent'

  return (
    <Modal
      open
      onClose={requestClose}
      title="Highlight Reel Builder"
      disableClose={exporting}
      maxWidth="max-w-5xl"
      footer={
        <div onKeyDown={(event) => event.stopPropagation()} className="flex flex-wrap items-center justify-between gap-3">
          {pendingAction === 'close' ? (
            <>
              <p className="text-sm text-warning" role="status">Save your changes before closing?</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={() => setPendingAction(null)}>Keep editing</Button>
                <Button variant="secondary" onClick={onClose}>Discard and close</Button>
                <Button onClick={handleSave} disabled={!canSave}>Save and close</Button>
              </div>
            </>
          ) : (
            <>
              <div className="text-xs text-text-tertiary" aria-live="polite">
                {inReel.length} clip{inReel.length === 1 ? '' : 's'}
                {plan && <> · {formatTimelineTime(plan.duration, 1)}</>}
                {plan && titleCards ? ' with title cards' : ''}
              </div>
              <div className="flex flex-wrap gap-2">
                {exporting ? (
                  <Button variant="danger" onClick={() => abortRef.current?.abort()}>Cancel export</Button>
                ) : (
                  <>
                    <Button variant="ghost" onClick={requestClose}>Close</Button>
                    <Button variant="secondary" onClick={handleSave} disabled={!canSave}>
                      <Save className="h-4 w-4" aria-hidden="true" />
                      {selectedId ? 'Save changes' : 'Save reel'}
                    </Button>
                    <Button onClick={handleExport} disabled={!canExport}>Export MP4</Button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-4 p-4 sm:p-6" onKeyDown={(event) => event.stopPropagation()}>
        <div className="grid gap-x-5 gap-y-3 border-b border-border-subtle pb-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div>
            <label htmlFor="reel-picker" className="mb-1 block text-sm font-medium text-text-secondary">Project reels</label>
            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <Select
                id="reel-picker"
                value={selectedId ?? ''}
                onChange={(event) => selectReel(reels.find((reel) => reel.id === event.target.value))}
                disabled={dirty || rendering}
                aria-describedby={dirty ? 'reel-draft-status' : undefined}
                className="min-w-0 flex-1 disabled:opacity-50"
              >
                <option value="">New reel</option>
                {reels.map((reel) => <option key={reel.id} value={reel.id}>{reel.name}</option>)}
              </Select>
              {selectedId && (
                <Button
                  variant="ghost"
                  disabled={rendering}
                  onClick={() => setPendingAction((action) => action === 'delete' ? null : 'delete')}
                  aria-label="Delete saved reel"
                  title="Delete saved reel"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
            {dirty && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs">
                <span id="reel-draft-status" role="status" className="text-warning">Save or discard edits to switch reels.</span>
                <Button variant="ghost" size="sm" onClick={() => { setDraft(baseline); setPendingAction(null) }} disabled={rendering}>
                  Discard edits
                </Button>
              </div>
            )}
          </div>
          <div>
            <label htmlFor="reel-name" className="mb-1 block text-sm font-medium text-text-secondary">Reel name</label>
            <input
              id="reel-name"
              type="text"
              value={effectiveName}
              onChange={(event) => setDraft((old) => ({ ...old, name: event.target.value }))}
              disabled={optionsDisabled}
              placeholder={defaultName}
              aria-invalid={!!nameError}
              aria-describedby="reel-name-help"
              className={inputClass + ' w-full'}
            />
            <p id="reel-name-help" className={nameError ? 'mt-1 text-xs text-warning' : 'mt-1 truncate text-xs text-text-tertiary'}>
              {nameError ?? <>Exports as <span className="text-text-secondary">{buildReelBaseName(effectiveName)}.mp4</span></>}
            </p>
          </div>
          {selectedId && pendingAction === 'delete' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-error/20 bg-error-subtle px-3 py-2 text-sm sm:col-span-2">
              <span className="text-error">Delete “{baseline.name}” from this project?</span>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setPendingAction(null)}>Cancel</Button>
                <Button size="sm" variant="danger" disabled={rendering} onClick={() => { removeReel(selectedId); selectReel() }}>Delete reel</Button>
              </div>
            </div>
          )}
        </div>

        {probeError && (
          <div className="flex items-center gap-2 rounded-lg border border-error/20 bg-error-subtle px-3 py-2 text-sm text-error">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Could not read video info. {probeError}</span>
          </div>
        )}
        {loadingProbe && !probeError && (
          <div className="flex items-center gap-2 text-sm text-text-tertiary" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Reading video info…</span>
          </div>
        )}

        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <ReelSequence
            clips={clips}
            inReel={inReel}
            missingClipCount={missingClipCount}
            videoSrc={videoSrc}
            allTags={allTags}
            tagKeys={tagKeys}
            selectedClipId={activeClipId}
            disabled={exporting}
            outcomes={kept}
            durationFor={(clip) => probe ? buildOutputTimeline(clip, frozenAnnotations, probe.fps, speedSteps).duration : clip.end - clip.start}
            onToggleTag={toggleTag}
            onClearTags={() => setTagKeys(new Set())}
            onAdd={(ids) => setDraft((old) => ({ ...old, clipIds: [...new Set([...old.clipIds, ...ids])] }))}
            onRemove={(id) => {
              setDraft((old) => ({ ...old, clipIds: old.clipIds.filter((clipId) => clipId !== id) }))
              if (activeClipId === id) setActiveClipId(null)
            }}
            onMove={(id, toIndex) => setDraft((old) => ({
              ...old,
              clipIds: [...moveInOrder(inReel.map((clip) => clip.id), id, toIndex), ...old.clipIds.filter((clipId) => !clipById.has(clipId))],
            }))}
            onSelect={setActiveClipId}
          />

          <div className="min-w-0 space-y-4">
            <ReelPreview
              plan={plan}
              probe={probe}
              sourcePath={sourcePath}
              annotations={annotations}
              speedRegions={speedRegions}
              voiceClips={voiceClips}
              voiceDuck={voiceDuck}
              audioMix={audioMix}
              quality={quality}
              disabled={exporting}
              activeClipId={activeClipId}
              onRenderingChange={setPreviewRendering}
            />
            <fieldset className="min-w-0 space-y-3 rounded-lg border border-border-subtle px-3 pb-3 pt-1" disabled={optionsDisabled}>
              <legend className="px-1 text-sm font-semibold text-text-primary">Reel options</legend>
              <label className="flex items-center gap-2 text-sm text-text-secondary">
                <input type="checkbox" checked={titleCards} onChange={(event) => changeOptions({ titleCards: event.target.checked })} className={checkboxClass} />
                Title card before each clip
              </label>
              {titleCards && (
                <label className="flex flex-wrap items-center gap-2 pl-6 text-xs text-text-secondary">
                  <span>Card duration</span>
                  <input
                    type="number"
                    min={MIN_CARD_SECONDS}
                    max={MAX_CARD_SECONDS}
                    step={0.5}
                    value={cardSeconds}
                    onChange={(event) => changeOptions({ cardSeconds: clampCardSeconds(event.target.valueAsNumber) })}
                    aria-label="Title card seconds"
                    className={inputClass + ' w-20 tabular-nums'}
                  />
                  <span>seconds</span>
                </label>
              )}
              <label className="flex items-center gap-2 text-sm text-text-secondary">
                <input type="checkbox" checked={saveIndividual} onChange={(event) => changeOptions({ saveIndividual: event.target.checked })} className={checkboxClass} />
                Also save individual clips
              </label>
              {saveIndividual && (
                <label className="flex items-center gap-2 pl-6 text-sm text-text-secondary">
                  <input type="checkbox" checked={saveEditable} onChange={(event) => changeOptions({ saveEditable: event.target.checked })} className={checkboxClass} />
                  With editable copies
                </label>
              )}
              <label className="flex items-center justify-between gap-2 text-sm text-text-secondary">
                Quality
                <Select value={quality} onChange={(event) => changeOptions({ quality: event.target.value as ClipExportQuality })}>
                  <option value="high">High (1080p)</option>
                  <option value="medium">Medium (720p)</option>
                  <option value="low">Low (480p)</option>
                </Select>
              </label>
            </fieldset>
          </div>
        </div>

        <div className="border-t border-border-subtle pt-3">
          <ExportFolderRow folder={folder} needsFolder={needsFolder} onChange={changeFolder} disabled={exporting || !hasElectron} />
        </div>

        {lowSpace && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm bg-warning-subtle border border-warning/20" role="status">
            <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0" />
            <span className="text-warning">{lowSpace}</span>
          </div>
        )}

        {exporting && (
          <div aria-live="polite">
            <div className="flex justify-between text-sm mb-1">
              <span className="text-text-tertiary">{phase.progress ? reelProgressLabel(phase.progress) : 'Starting…'}</span>
              <span className="text-text-primary tabular-nums">{percent}%</span>
            </div>
            <div className="h-2 bg-surface-sunken rounded-full overflow-hidden">
              <div className="h-full bg-accent transition-all duration-200 rounded-full" style={{ width: `${percent}%` }} />
            </div>
          </div>
        )}

        {phase.kind === 'done' && (
          <div className="flex items-center justify-between gap-3 rounded-lg p-3 text-sm border bg-success-subtle border-success/20" role="status">
            <span className="text-success truncate">Saved {baseName(phase.outputPath)}</span>
            <Button size="sm" variant="secondary" onClick={() => void window.electronAPI.showExportedFile(phase.outputPath)}>
              <FolderOpen className="w-3.5 h-3.5" />
              Show in folder
            </Button>
          </div>
        )}
        {phase.kind === 'failed' && (
          <div className="rounded-lg p-3 text-sm border bg-error-subtle border-error/20" role="status">
            <p className="text-error break-words">{phase.message}</p>
          </div>
        )}
        {phase.kind === 'cancelled' && (
          <div className="rounded-lg p-3 text-sm border bg-surface-sunken border-border-subtle text-text-secondary" role="status">
            Cancelled. Nothing was kept except individual clips that had already finished.
          </div>
        )}
      </div>
    </Modal>
  )
}
