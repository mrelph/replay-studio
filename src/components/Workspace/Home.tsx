import { CalendarDays, ArrowUpRight, BookOpen, ChevronRight, Clapperboard, Film, FolderOpen, LibraryBig, ListVideo, MonitorPlay, Package, Search, Users, X } from 'lucide-react'
import { useAppStore } from '@/stores/appStore'
import { Button, IconButton, Kbd } from '@/components/ui'
import RecentProjects from '../RecentProjects'
import type { Tab } from '../Season/Season'

const destinations = [
  { tab: 'Plays', icon: Search, label: 'Find plays', detail: 'Search across games' },
  { tab: 'Players', icon: Users, label: 'Player development', detail: 'Compare clips and track goals' },
  { tab: 'Reel', icon: Clapperboard, label: 'Season reel', detail: 'Arrange and export plays' },
  { tab: 'Presentation', icon: MonitorPlay, label: 'Presentation studio', detail: 'Plan a team film session' },
  { tab: 'Packages', icon: Package, label: 'Player packages', detail: 'Save reports and backups' },
  { tab: 'Queue', icon: ListVideo, label: 'Export queue', detail: 'Check progress and retry' },
] as const

/** A static half-rink diagram keeps the start screen useful even without recent footage. */
function Breakout() {
  return <svg viewBox="0 0 380 220" aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 h-full w-auto text-accent max-md:opacity-30">
    <g fill="none" stroke="currentColor" transform="translate(36 -46) rotate(-13 165 150)">
      <g opacity=".24" strokeWidth="1.4">
        <rect width="410" height="312" rx="90" />
        <path d="M44 12v288M216 0v312M307 0v312" />
        <circle cx="113" cy="76" r="46"/><circle cx="113" cy="236" r="46"/>
        <circle cx="307" cy="156" r="46"/><path d="M44 134a22 22 0 0 1 0 44M44 146h-8v20h8"/>
      </g>
      <path d="M66 195Q64 99 169 84" strokeWidth="2.8" strokeLinecap="round"/>
      <path d="m155 77 17 6-12 12" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M65 205 204 174 264 71" strokeWidth="2.4" strokeDasharray="5 6" opacity=".86"/>
      <g fill="currentColor" stroke="var(--color-bg-elevated)" strokeWidth="3">
        <circle cx="65" cy="205" r="9"/><circle cx="204" cy="174" r="9"/><circle cx="264" cy="71" r="9"/>
      </g>
      <circle cx="204" cy="174" r="16" strokeWidth="1.5"/>
      <path d="m128 138 12 12m0-12-12 12m90-43 12 12m0-12-12 12m57 95 12 12m0-12-12 12" stroke="#f19a55" strokeWidth="3.5" strokeLinecap="round"/>
    </g>
  </svg>
}

interface Props {
  preGame: () => void
  video: (path?: string) => void
  project: (path?: string) => void
  season: (tab?: Tab) => void
  commands: () => void
  shortcuts: () => void
}

export default function Home({ preGame, video, project, season, commands, shortcuts}: Props) {
  const files = useAppStore(s => s.recentFiles)
  const remove = useAppStore(s => s.removeRecentFile)
  return <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-7 py-7 text-text-primary">
    <div className="mx-auto my-auto w-full max-w-5xl">
      <section className="relative isolate overflow-hidden rounded-xl border border-border bg-surface-elevated">
        <Breakout/>
        <div className="relative w-fit p-7 lg:p-9">
          <h1 className="text-3xl font-semibold tracking-tight">Review game film</h1>
          <p className="mt-2 text-sm text-text-secondary">Drop a video here or open a saved project.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button size="lg" onClick={() => video()}><Film size={16}/>Open video</Button>
            <Button size="lg" variant="secondary" onClick={() => project()}><FolderOpen size={16}/>Open project</Button>
            <Button size="lg" variant="secondary" onClick={preGame}><CalendarDays size={16}/>PreGame</Button>
          </div>
        </div>
      </section>
      <nav aria-label="Season shortcuts" className="mt-6">
        <Button variant="ghost" className="!px-0 !text-base !font-semibold !text-text-primary hover:!text-accent" onClick={() => season()}>
          <LibraryBig size={18}/>Season library<ArrowUpRight size={15}/>
        </Button>
        <div className="mt-2 grid grid-cols-2 gap-x-6 lg:grid-cols-3">
          {destinations.map(({tab, icon: Icon, label, detail}) =>
            <button key={tab} onClick={() => season(tab)} aria-label={label}
              className="group flex min-w-0 items-center gap-3 border-t border-border-subtle py-3 text-left transition-colors hover:bg-surface-elevated focus-visible:outline-accent">
              <Icon size={19} className="ml-2 shrink-0 text-accent"/>
              <span className="flex-1"><span className="block text-sm font-medium">{label}</span>
                <span className="mt-0.5 block text-xs text-text-secondary">{detail}</span></span>
              <ChevronRight className="mr-2 shrink-0 text-text-tertiary group-hover:text-accent" size={15}/>
            </button>)}
        </div>
      </nav>
      <RecentProjects open={project}/>
      {!!files.length && <section className="mt-6">
        <h2 className="mb-2 text-sm font-medium text-text-secondary">Recent videos</h2>
        {files.slice(0,5).map(file => <div key={file.path} className="flex items-center gap-2 border-t border-border-subtle">
          <button className="flex min-w-0 flex-1 items-center gap-3 py-2 text-sm hover:text-accent" title={file.path} onClick={() => video(file.path)}>
            <Film size={15} className="shrink-0 text-text-secondary"/><span className="truncate">{file.name}</span>
          </button>
          <IconButton aria-label={'Forget ' + file.name} size="sm" onClick={() => remove(file.path)}><X size={14}/></IconButton>
        </div>)}
      </section>}
      <div className="mt-5 flex flex-wrap gap-4 border-t border-border-subtle pt-3">
        <Button size="sm" variant="ghost" onClick={() => window.electronAPI.showUserGuide()}><BookOpen size={14}/>User guide</Button>
        <Button size="sm" variant="ghost" onClick={commands}><Search size={14}/>Find a command</Button>
        <Button size="sm" variant="ghost" onClick={shortcuts}><Kbd>?</Kbd>Keyboard shortcuts</Button>
      </div>
    </div>
  </main>
}
