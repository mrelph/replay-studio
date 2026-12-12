import { useState } from 'react'
import { Clapperboard } from 'lucide-react'
import { Button, Select } from '@/components/ui'
import type { SeasonPick } from '@/types/season'
import { MAX_SEASON_REEL_CLIPS } from '@/types/seasonExport'
import { useProductionStore } from '@/stores/productionStore'

export default function SeasonExport({ items }: { items: SeasonPick[] }) {
  const [title, setTitle] = useState('Season highlights')
  const [withIntro, setWithIntro] = useState(true)
  const [transitions, setTransitions] = useState<'cut'|'dip'>('dip')
  const [drawings, setDrawings] = useState(true)
  const [narration, setNarration] = useState(false)
  const queue = useProductionStore(state => state.queue)
  const overLimit = items.length > MAX_SEASON_REEL_CLIPS
  const start = () => {
    const first = items[0].game
    const team = items.every(item => item.game.teamId === first.teamId && item.game.season === first.season)
    const games = new Set(items.map(item => item.game.id)).size
    const caption = [team && first.teamName, team && first.season, games + (games === 1 ? ' game' : ' games')].filter(Boolean).join('  ·  ')
    queue({
      title, drawings, narration, transitions,
      intro: withIntro ? { title, context: caption, brand: team ? first.graphics : undefined } : undefined,
      slides: items.map(pick => ({
        kind:'play', pick, title:[pick.clip.name, pick.game.opponent ? 'vs ' + pick.game.opponent : pick.game.name].join(' · '),
      })),
    }, 'dialog')
  }
  return <section aria-label="Season reel export" className="space-y-3 rounded-lg border border-border bg-surface-base p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="font-semibold">Export season reel</h3>
        <p className="text-xs text-text-secondary">1080p MP4 · 30 fps · One chapter per play</p>
      </div>
      <Button onClick={start} disabled={overLimit || !title.trim()}><Clapperboard size={16}/>Export MP4</Button>
    </div>
    <div className="flex flex-wrap gap-4">
      <label className="flex min-w-0 grow flex-col gap-1 text-xs text-text-secondary">
        Reel title
        <input className="rounded-md border border-border bg-surface-sunken px-3 py-1.5 text-sm text-text-primary" maxLength={120} value={title} onChange={e => setTitle(e.target.value)}/>
      </label>
      <label className="flex flex-col gap-1 text-xs text-text-secondary">
        Transitions
        <Select value={transitions} onChange={e => setTransitions(e.target.value === 'cut' ? 'cut':'dip')}>
          <option value="dip">Dip to black</option><option value="cut">Straight cuts</option>
        </Select>
      </label>
    </div>
    <div className="flex flex-wrap gap-4">
      <label><input type="checkbox" checked={withIntro} onChange={e => setWithIntro(e.target.checked)}/> Animated opening title</label>
      <label><input type="checkbox" checked={drawings} onChange={e => setDrawings(e.target.checked)}/> Saved drawings and tactics</label>
      <label><input type="checkbox" checked={narration} onChange={e => setNarration(e.target.checked)}/> Saved narration</label>
    </div>
    <p className="text-xs text-text-secondary">{drawings || narration ? 'Includes saved camera and timing edits. Check shared plays before sending commentary.' : 'Uses original footage and game audio.'} The save dialog opens after preparation.</p>
    {overLimit && <p role="alert">Choose up to {MAX_SEASON_REEL_CLIPS} clips.</p>}
  </section>
}
