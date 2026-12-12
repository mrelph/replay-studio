import { useEffect, useState } from 'react'
import { FileVideo, X } from 'lucide-react'
import { forgetProject, projectCovers } from '@/utils/recentProjects'
import { toast } from './ui'

export default function RecentProjects({ open, compact }: { open: (file: string) => void; compact?: boolean }) {
  const [files, setFiles] = useState<string[]>([])
  const [covers] = useState(projectCovers)
  useEffect(() => {
    void window.electronAPI?.recentProjects().then(setFiles).catch(() => undefined)
  }, [])
  if (!files.length) return null
  return <section className="mt-6 text-left">
    <h3 className="text-sm font-medium text-text-tertiary mb-2">Recent projects</h3>
    <div className={compact ? "grid grid-cols-1 gap-2" : "grid grid-cols-1 sm:grid-cols-2 gap-2"}>
      {files.map(file => {
        const name = file.split(/[\\/]/).pop()
        return <div key={file} className="flex min-w-0 items-center rounded-lg border border-border-subtle bg-surface-elevated hover:border-accent">
          <button title={file} onClick={() => open(file)} className="min-w-0 flex flex-1 items-center gap-2 text-sm text-text-primary p-2">
            {covers[file] ? <img className="w-16 rounded" alt="" src={covers[file]} /> : <FileVideo className="w-6 shrink-0 text-accent" />}
            <span className="truncate">{name}</span>
          </button>
          <button aria-label={'Remove ' + name + ' from recent projects'} className="p-2 text-text-tertiary hover:text-error"
            onClick={() => void forgetProject(file).then(() => setFiles(items => items.filter(item => item !== file)))
              .catch(() => toast('error', 'Could not update recent projects'))}><X size={15} /></button>
        </div>
      })}
    </div>
  </section>
}
