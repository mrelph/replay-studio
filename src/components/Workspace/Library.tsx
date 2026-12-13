import { CalendarDays, Film, FolderOpen, X, PackageOpen } from 'lucide-react'
import { useState } from 'react'
import { Button, IconButton } from '@/components/ui'
import RecentProjects from '@/components/RecentProjects'
import TeamProfiles from '@/components/Teams/TeamProfiles'
import { useAppStore } from '@/stores/appStore'

interface Props {
  preGame: () => void
  open: (path?: string) => void
  game: (path: string) => void
  close: () => void
  season: () => void
  collect: () => void
}

export default function Library({ preGame,  open, game, close, collect, season }: Props) {
  const [teams, setTeams] = useState(true)
  const files = useAppStore(s => s.recentFiles)
  const remove = useAppStore(s => s.removeRecentFile)
  return <section className="flex-1 min-h-0 flex flex-col bg-surface-elevated text-text-primary">
    <div className="p-3 space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-sm">Library</h2>
        <IconButton size="sm" aria-label="Close library" onClick={close}><X size={16} /></IconButton>
      </div>
      <Button className="w-full" size="sm" onClick={season}><Film size={15}/>Season library</Button>
      <Button className="w-full" size="sm" variant="secondary" onClick={preGame}><CalendarDays size={15}/>PreGame</Button>
      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-surface-sunken">
        <Button size="sm" aria-pressed={teams} variant={teams ? 'primary' : 'ghost'} onClick={() => setTeams(true)}>Team profiles</Button>
        <Button size="sm" aria-pressed={!teams} variant={teams ? 'ghost' : 'primary'} onClick={() => setTeams(false)}>Games & projects</Button>
      </div>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto">
      {teams ? <div className="px-3 pb-4"><TeamProfiles /></div> : <div className="px-3 pb-4 text-xs">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => open()}><FolderOpen size={14}/>Open project</Button>
          <Button variant="secondary" size="sm" onClick={collect}><PackageOpen size={14}/>Collect project</Button>
        </div>
        <RecentProjects open={open} compact />
        <h3 className="mt-5 mb-2 text-sm font-medium text-text-secondary">Recent videos</h3>
        {files.map(file => <div key={file.path} className="flex items-center gap-2 border-b border-border-subtle">
          <button className="flex-1 min-w-0 flex items-center py-3 gap-2 hover:text-accent" title={file.path} onClick={() => game(file.path)}>
            <Film size={15} className="shrink-0 text-text-tertiary" /><span className="truncate">{file.name}</span>
          </button>
          <IconButton aria-label={'Forget ' + file.name} size="sm" onClick={() => remove(file.path)}><X size={14} /></IconButton>
        </div>)}
      </div>}
    </div>
  </section>
}
