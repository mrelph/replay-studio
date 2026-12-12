import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleCheck, Film, FolderOpen, Loader2, UsersRound } from 'lucide-react'
import { Button, Modal, Select } from '@/components/ui'
import ExportFolderRow from '@/components/Export/ExportFolderRow'
import { useExportFolder } from '@/components/Export/useExportFolder'
import { useVideoProbe } from '@/components/Export/useVideoProbe'
import { useAppStore } from '@/stores/appStore'
import { useCameraStore } from '@/stores/cameraStore'
import { useClipStore } from '@/stores/clipStore'
import { useCoachingStore } from '@/stores/coachingStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { defaultPlayerFeedback, useFeedbackStore } from '@/stores/feedbackStore'
import { useSpeedStore } from '@/stores/speedStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import { useVideoStore } from '@/stores/videoStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { queuedFeedback, runFeedbackBatch, type FeedbackExportEntry, type FeedbackPackage, type FeedbackReelContext } from '@/export/feedbackBatch'
import { buildFeedbackPlan, feedbackBaseName, feedbackClipGroups } from '@/export/feedbackPlan'
import { buildOutputTimeline, exportSpeedSteps } from '@/export/outputTimeline'
import { withVoiceFreezes } from '@/export/voiceMix'
import { playerLabel } from '@/utils/rosterImport'
import { formatTimelineTime } from '@/utils/timelineViewport'
import type { ClipExportQuality } from '@/types/clip'
import { exportBlockedByTake } from '@/voice/takeRecording'
import FeedbackEditor from './FeedbackEditor'

interface FeedbackBatch {
  packages: FeedbackPackage[]
  folder: string
  context: FeedbackReelContext
  includePdf: boolean
  entries: FeedbackExportEntry[]
}

const stageLabel: Record<FeedbackExportEntry['stage'], string> = {
  queued: 'Queued', video: 'Exporting MP4', pdf: 'Building PDF summary', saved: 'Saved', failed: 'Failed', cancelled: 'Cancelled',
}

export default function FeedbackDialog({ videoSrc, onClose }: { videoSrc: string; onClose: () => void }) {
  const clips = useClipStore((s) => s.clips)
  const roster = useCoachingStore((s) => s.roster)
  const teamProfileId = useTeamProfileStore((s) => s.active?.id)
  const feedback = useFeedbackStore((s) => s.feedback)
  const annotations = useDrawingStore((s) => s.annotations)
  const speedRegions = useSpeedStore((s) => s.regions)
  const voiceClips = useVoiceStore((s) => s.clips)
  const { sourcePath, probe, error: probeError, loading } = useVideoProbe(videoSrc)
  const { folder, needsFolder, changeFolder, resolveFolderForExport } = useExportFolder()
  const [editing, setEditing] = useState<string>()
  const [excludedPlayers, setExcludedPlayers] = useState(() => new Set<string>())
  const [includePdf, setIncludePdf] = useState(false)
  const [includeVoice, setIncludeVoice] = useState(true)
  const [quality, setQuality] = useState<ClipExportQuality>('high')
  const [running, setRunning] = useState(false)
  const [batch, setBatch] = useState<FeedbackBatch>()
  const [message, setMessage] = useState<string>()
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])

  const groups = useMemo(() => feedbackClipGroups(roster, clips, feedback, teamProfileId), [roster, clips, feedback, teamProfileId])
  const active = groups.find((group) => group.key === editing) ?? groups[0]
  const selected = groups.filter((group) => group.included.length && !excludedPlayers.has(group.key))
  const durations = useMemo(() => {
    if (!probe) return new Map<string, number>()
    const freezes = withVoiceFreezes(annotations, includeVoice ? voiceClips : [], probe.fps)
    const speedSteps = exportSpeedSteps(speedRegions, probe)
    return new Map(clips.map((clip) => [clip.id, buildOutputTimeline(clip, freezes, probe.fps, speedSteps).duration]))
  }, [annotations, clips, includeVoice, probe, speedRegions, voiceClips])
  const durationFor = (clip: typeof clips[number]) => durations.get(clip.id) ?? clip.end - clip.start
  const saved = batch?.entries.filter((entry) => entry.stage === 'saved').length ?? 0
  const canRetry = batch && saved < batch.entries.length

  const changePlayerSelection = (key: string, checked: boolean) => {
    setExcludedPlayers((previous) => {
      const next = new Set(previous)
      if (checked) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const launch = async (retry?: FeedbackBatch) => {
    if (abortRef.current || useAppStore.getState().exportRunning || exportBlockedByTake()) return
    if (!retry && (!probe || !sourcePath || !folder || selected.length === 0)) return
    const controller = new AbortController()
    abortRef.current = controller
    useAppStore.getState().setExportRunning(true)
    setMessage(undefined)
    setRunning(true)
    try {
      let job = retry
      if (!job && probe && sourcePath) {
        const root = await resolveFolderForExport()
        if (!root || controller.signal.aborted) return
        const narration = includeVoice ? voiceClips : []
        const packages = selected.map<FeedbackPackage>((group, index) => {
          const draft = group.draft ?? defaultPlayerFeedback(group.player.tag, group.teamProfileId)
          const { plan, summaryClips } = buildFeedbackPlan(group.player, group.included, draft, probe, annotations, speedRegions, narration)
          return {
            key: group.key, name: playerLabel(group.player), baseName: feedbackBaseName(group.player, index + 1),
            plan, summaryClips, comments: draft.comments, objectives: draft.objectives,
          }
        })

        const output = await window.electronAPI.createFeedbackFolder(root)
        if (!output.ok) throw new Error(output.error)
        const { duck: voiceDuck, mixLevels: audioMix } = useVoiceStore.getState()
        const context = { probe, sourcePath, annotations, speedRegions, voiceClips: narration, voiceDuck, audioMix, quality, camera: useCameraStore.getState().keys }
        job = { packages, folder: output.path, includePdf, context, entries: queuedFeedback(packages) }
        setBatch(job)
      }
      if (!job) return
      const current = job
      await runFeedbackBatch({
        ...current,
        previous: current.entries,
        signal: controller.signal,
        onUpdate: (entries) => setBatch({ ...current, entries }),
      })
      if (controller.signal.aborted) setMessage('Export cancelled. You can retry unfinished packages.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not start the export')
    } finally {
      abortRef.current = null
      useAppStore.getState().setExportRunning(false)
      setRunning(false)
    }
  }

  const progress = batch ? Math.round(batch.entries.reduce((sum, entry) => sum + entry.percent, 0) / batch.entries.length) : 0
  const canExport = !!folder && !!probe && !!sourcePath && selected.length > 0 && !running

  return (
    <Modal open onClose={onClose} disableClose={running} title="Player Feedback Studio" maxWidth="max-w-5xl" footer={
      <div className="flex flex-wrap items-center justify-between gap-2" onKeyDown={(event) => event.stopPropagation()}>
        <div className="text-xs text-text-tertiary">{selected.length} player{selected.length === 1 ? '' : 's'} selected
          {batch && <span className="ml-2 tabular-nums">{saved}/{batch.entries.length} saved{running && ` · ${progress}%`}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {running ? <Button variant="danger" onClick={() => abortRef.current?.abort()}>Cancel export</Button> : (
            <>
              <Button variant="ghost" onClick={onClose}>Close</Button>
              {canRetry && <Button variant="secondary" onClick={() => void launch(batch)}>Retry unfinished</Button>}
              <Button disabled={!canExport} onClick={() => void launch()}><Film className="size-4" aria-hidden="true" />{batch ? 'Export new batch' : 'Export feedback'}</Button>
            </>
          )}
        </div>
      </div>
    }>
      <div className="space-y-4 p-4 sm:p-6" onKeyDown={(event) => event.stopPropagation()}>
        {!active ? (
          <div className="flex items-start gap-3 rounded-lg border border-dashed border-border-strong bg-surface-sunken p-5">
            <UsersRound className="mt-0.5 size-5 shrink-0 text-text-secondary" aria-hidden="true" />
            <div>
              <h3 className="font-medium text-text-primary">No player clips yet</h3>
              <p className="mt-1 text-sm text-text-secondary">{roster.length ? 'Apply a roster player tag to a clip in the Clips panel.' : 'Add a roster in Coaching Settings, then apply player tags in the Clips panel.'}</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-[minmax(11.5rem,1fr)_minmax(0,2.9fr)]">
            <fieldset className="min-w-0 rounded-lg border border-border-subtle p-2" disabled={running}>
              <legend className="px-1 text-sm font-semibold text-text-primary">Players</legend>
              <div className="mb-2 flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" onClick={() => setExcludedPlayers(new Set())}>Select all</Button>
                <Button size="sm" variant="ghost" onClick={() => setExcludedPlayers(new Set(groups.map((group) => group.key)))}>Clear</Button>
              </div>
              <ul className="max-h-[16rem] space-y-1 overflow-y-auto md:max-h-[25rem]">
                {groups.map((group) => {
                  const label = playerLabel(group.player)
                  const duration = group.included.reduce((total, clip) => total + durationFor(clip), 0)
                  const draft = group.draft ?? defaultPlayerFeedback(group.player.tag, group.teamProfileId)
                  const displayDuration = duration + (group.included.length && draft.introCard ? draft.introSeconds : 0)
                  return (
                    <li key={group.key} className={`flex items-center gap-2 rounded-md px-2 ${active.key === group.key ? 'bg-accent-subtle' : 'hover:bg-surface-hover'}`}>
                      <input type="checkbox" className="size-4 shrink-0 accent-accent" aria-label={`Export feedback for ${label}`}
                        checked={!!group.included.length && !excludedPlayers.has(group.key)} disabled={!group.included.length}
                        onChange={(event) => changePlayerSelection(group.key, event.target.checked)} />
                      <button type="button" onClick={() => setEditing(group.key)} aria-pressed={active.key === group.key}
                        className="min-w-0 flex-1 rounded py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                        <span className="block truncate text-sm font-medium text-text-primary" title={label}>{label}</span>
                        <span className="block text-xs tabular-nums text-text-tertiary">{group.included.length} clip{group.included.length === 1 ? '' : 's'} · {formatTimelineTime(displayDuration, 1)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </fieldset>
            <FeedbackEditor group={active} durationFor={durationFor} disabled={running} onReview={(clip) => {
              useClipStore.getState().selectClip(clip.id)
              useVideoStore.getState().pause()
              useVideoStore.getState().seek(clip.start)
              onClose()
            }} />
          </div>
        )}

        {active && (
          <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg border border-border-subtle p-3" disabled={running}>
            <legend className="px-1 text-sm font-semibold text-text-primary">Export options</legend>
            {includeVoice && voiceClips.length > 0 && <p className="basis-full text-xs text-text-secondary">Check shared plays before sending. Every player receiving a play hears its timeline narration.</p>}
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input type="checkbox" checked={includeVoice} disabled={voiceClips.length === 0} onChange={(event) => setIncludeVoice(event.target.checked)} className="size-4 accent-accent" />
              Include existing narration
            </label>
            <label className="flex items-center gap-2 text-sm text-text-primary">
              <input type="checkbox" checked={includePdf} onChange={(event) => setIncludePdf(event.target.checked)} className="size-4 accent-accent" />
              PDF with comments, objectives and stills
            </label>
            <label className="flex items-center gap-2 text-sm text-text-primary">Quality
              <Select className="h-8 text-xs" value={quality} onChange={(event) => setQuality(event.target.value as ClipExportQuality)}>
                <option value="high">High (source size)</option>
                <option value="medium">Medium (up to 720p)</option>
                <option value="low">Low (up to 480p)</option>
              </Select>
            </label>
            <div className="basis-full border-t border-border-subtle pt-3">
              <ExportFolderRow folder={folder} needsFolder={needsFolder} onChange={changeFolder} disabled={running} />
            </div>
          </fieldset>
        )}

        {probeError && <p role="alert" className="text-sm text-error">Could not read video info. {probeError}</p>}
        {loading && <p role="status" className="text-sm text-text-secondary">Reading video info…</p>}
        {message && <p role="status" className="text-sm text-text-primary">{message}</p>}
        {running && (
          <div className="flex items-center gap-3 text-xs text-text-secondary">
            <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
            <progress value={progress} max={100} className="h-2 flex-1 accent-accent" aria-label="Batch export progress" />
            <span className="tabular-nums">{progress}%</span>
          </div>
        )}
        {batch && (
          <section aria-label="Export results" className="rounded-lg border border-border-subtle p-3">
            <h3 className="mb-2 text-sm font-semibold text-text-primary" role="status">{saved} of {batch.entries.length} player packages saved</h3>
            <ul className="divide-y divide-border-subtle">
              {batch.entries.map((entry) => (
                <li key={entry.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <span className="font-medium text-text-primary">{entry.name}</span>
                    <span className={`ml-2 text-xs ${entry.stage === 'failed' ? 'text-error' : 'text-text-secondary'}`}>{stageLabel[entry.stage]}</span>
                    {entry.error && <p className="mt-1 break-words text-xs text-error">{entry.error}</p>}
                  </div>
                  <div className="flex items-center gap-1.5 text-success">
                    {entry.stage === 'saved' && <CircleCheck className="size-4" aria-hidden="true" />}
                    {[['MP4', entry.videoPath], ['PDF', entry.pdfPath]].map(([label, file]) => file && (
                      <Button key={label} size="sm" variant="secondary" aria-label={`Show ${label} for ${entry.name} in folder`}
                        onClick={() => void window.electronAPI.showExportedFile(file)}><FolderOpen className="size-3.5" aria-hidden="true" />{label}</Button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}
