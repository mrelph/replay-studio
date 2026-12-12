import { useEffect, useState } from 'react'
import { FolderOpen, Play, RotateCcw, X } from 'lucide-react'
import { Button, IconButton, toast } from '@/components/ui'
import { pending, useProductionStore } from '@/stores/productionStore'

export function ProductionQueue() {
  const {jobs, storageError, cancel, retry, dismiss, play} = useProductionStore()
  const [folder, setFolder] = useState('')
  useEffect(() => {
    void window.electronAPI.getExportFolder().then(value => setFolder(value.path)).catch(() => setFolder('Unavailable'))
    return window.electronAPI.onExportFolderChanged(value => setFolder(value.path))
  }, [])
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">Background exports</h3>
        <p className="break-all text-xs text-text-secondary">Presentations and player MP4s save in {folder}</p>
      </div>
      <Button size="sm" variant="secondary" onClick={() => void window.electronAPI.chooseExportFolder()}>Change folder</Button>
    </div>
    <p className="text-xs text-text-secondary">Exports keep running while you edit. After reopening Replay Studio, resume unfinished MP4 exports from here. Temporary previews last until dismissed or the app closes.</p>
    {storageError && <p role="alert" className="text-xs text-error">{storageError}</p>}
    {!jobs.length && <p className="rounded-xl border border-dashed border-border p-8 text-center">No jobs yet. Create a reel, presentation or player package.</p>}
    {jobs.map(job => <article key={job.id} className="flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-base p-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="truncate font-medium">{job.plan.title}</div>
        <p className={'break-all text-xs ' + (job.status === 'failed' ? 'text-error':'text-text-secondary')}>{job.detail}</p>
        {job.status === 'rendering' && <progress className="h-2 w-full accent-accent" aria-label="Production progress" value={job.percent} max={100}/>}
      </div>
      {pending(job) ? <Button variant="secondary" size="sm" onClick={() => cancel(job.id)}>Cancel</Button> : <>
        {job.result ? job.result.previewId ?
          <Button size="sm" onClick={() => play(job.id)}><Play size={14}/>Present</Button> :
          <Button size="sm" variant="secondary" onClick={async () => {
            if (!await window.electronAPI.showExportedFile(job.result!.path)) toast('error','File unavailable')
          }}><FolderOpen size={14}/>Show in folder</Button> :
          <Button size="sm" variant="secondary" onClick={() => retry(job.id)}><RotateCcw size={14}/>{job.status === 'interrupted' ? 'Resume export' : 'Retry'}</Button>}
        <IconButton size="sm" aria-label={'Dismiss ' + job.plan.title} onClick={() => dismiss(job.id)}><X size={14}/></IconButton>
      </>}
    </article>)}
  </div>
}

export function QueueStatus({open}: {open:()=>void}) {
  const jobs = useProductionStore(s => s.jobs)
  const storageError = useProductionStore(s => s.storageError)
  const active = jobs.find(pending)
  const recent = active ?? jobs.find(job => job.status === 'interrupted') ?? jobs[jobs.length-1]
  if (!recent && !storageError) return null
  return <button type="button" onClick={open} className="flex max-w-full items-center gap-2 truncate rounded-md bg-accent/10 px-3 py-1 text-xs text-text-primary">
    <strong className="shrink-0">{active ? jobs.filter(pending).length + ' queued · ' + active.percent + '%' : 'View queue'}</strong>
    <span role="status" className="truncate">{recent?.detail ?? storageError}</span>
  </button>
}
