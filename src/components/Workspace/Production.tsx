import { Clapperboard, Download, Scissors, Users, X, ChevronRight } from 'lucide-react'
import { IconButton } from '@/components/ui'
import { useCoachingStore } from '@/stores/coachingStore'
import { useClipStore } from '@/stores/clipStore'
import { useReelStore } from '@/stores/reelStore'
import { useVoiceStore } from '@/stores/voiceStore'

interface Props {
  present: () => void
  feedback: () => void
  reel: () => void
  clips: () => void
  range: () => void
  close: () => void
  review: () => void
}
export default function Production({ present, feedback, reel, clips, range, close, review }: Props) {
  const library = useClipStore(s => s.clips)
  const roster = useCoachingStore(s => s.roster)
  const reels = useReelStore(s => s.reels)
  const takes = useVoiceStore(s => s.clips.length)
  const tags = new Set(library.flatMap(clip => clip.tags.map(tag => tag.toLowerCase())))
  const tagged = roster.filter(player => tags.has(player.tag.toLowerCase())).length
  const options = [
    { title: 'Presentation studio', detail: 'Build a film session with chapters, diagrams and discussion pauses.', icon: Clapperboard, run: present },
    { title: 'Player feedback', detail: tagged ? 'Build individual reels and illustrated coaching notes.' : 'Tag clips with roster players to group their plays.', icon: Users, run: feedback },
    { title: 'Reel builder', detail: 'Order plays, add title cards and preview a sequence.', icon: Clapperboard, run: reel },
    { title: 'Export clips', detail: 'Save plays as separate files, with optional editable copies.', icon: Scissors, run: clips },
    { title: 'Export video', detail: 'Render the current range as MP4 or GIF.', icon: Download, run: range },
  ]
  return <section className="flex-1 min-h-0 overflow-y-auto p-4 bg-surface-elevated text-text-primary">
    <div className="flex items-center justify-between"><h2 className="font-semibold text-sm">Produce</h2>
      <IconButton aria-label="Close production" size="sm" onClick={close}><X size={16} /></IconButton>
    </div>
    <div className="my-4 flex justify-between border-y border-border-subtle py-3">
      {[[library.length, 'Clips'], [tagged, 'Players'], [reels.length, 'Reels'], [takes, 'Voice pieces']].map(([n, title]) =>
        <div key={title} className="text-xs text-text-secondary"><strong className="block text-lg studio-time text-text-primary">{n}</strong>{title}</div>)}
    </div>
    <div className="space-y-2">
      {options.map(({ title, detail, icon: Icon, run }) =>
        <button key={title} onClick={run} disabled={!library.length && run !== range && run !== present} aria-label={title}
          className="group w-full flex items-center gap-3 p-3 border border-border-subtle rounded-lg text-left enabled:hover:border-accent disabled:opacity-50 transition-colors">
          <Icon size={19} className="text-accent shrink-0" />
          <span className="flex-1"><strong className="text-sm">{title}</strong>
            <span className="mt-1 block text-xs leading-relaxed text-text-secondary">{detail}</span></span>
          <ChevronRight size={14} className="group-hover:text-accent" />
        </button>)}
    </div>
    <button onClick={review} className="mt-4 text-xs font-medium text-accent">{library.length ? 'Filter and review clips' : 'Mark a play in Review'} →</button>
    {!!reels.length && <div className="mt-5 border-t border-border-subtle pt-3 text-xs text-text-secondary">
      <h3 className="font-semibold text-text-primary mb-2">Saved in Reel builder</h3>
      {reels.map(r => <p className="flex gap-2 py-1" key={r.id}><span className="truncate flex-1">{r.name}</span>{r.clipIds.length} clips</p>)}
    </div>}
  </section>
}
