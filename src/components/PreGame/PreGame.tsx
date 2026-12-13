import { useState } from 'react'
import { ArrowLeft, FileDown, Film, Users } from 'lucide-react'
import { Button, Modal, toast } from '@/components/ui'
import { usePreGameStore } from '@/stores/preGameStore'
import type { PreGameSnapshot } from '@/types/preGame'
import Connection from './Connection'
import GameReview from './GameReview'

interface Props {
  src: string | null
  open: () => Promise<string | null>
  close: () => void
  done: (start?: number) => void
}

export default function PreGame({ src, open, close, done }: Props) {
  const saved = usePreGameStore(s => s.link)
  const [link, setLink] = useState(saved)
  const [videoRevision, setVideoRevision] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [source, setSource] = useState(src)
  const game = link?.game

  function choose(next: PreGameSnapshot) {
    setError('')
    const same = saved?.game.gameId === next.gameId && saved.game.teamId === next.teamId
    if (same && (!saved.mediaId || next.media.some(m => m.id === saved.mediaId))) setLink({ ...saved, game: next })
    else setLink({ game: next, anchors: [], mediaId: null, before: 8, after: 4 })
  }

  async function pick(kind: 'file' | 'video') {
    setError('')
    setLoading(true)
    try {
      if (kind === 'file') {
        const next = await window.electronAPI.openPreGameFile()
        if (next) choose(next)
      } else {
        const url = await open()
        if (url) {
          setVideoRevision(n => n + 1)
          setSource(url)
          setLink(previous => previous && { ...previous, mediaId: null, anchors: [] })
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': Error: /,'') : 'Could not open the file.')
    } finally { setLoading(false) }
  }

  const ready = game && source && source === src
  return <Modal open title={ready ? 'PreGame · Review plays' : 'Import from PreGame'} maxWidth={ready ? 'max-w-6xl' : 'max-w-2xl'}
    onClose={close} disableClose={loading}>
    <div className="space-y-4 p-5 text-sm text-text-primary">
      {!game && <>
        {saved && <Button variant="secondary" onClick={() => setLink(saved)}>Return to linked game</Button>}
        <Connection onGame={choose} />
        <div className="flex items-center justify-between gap-4 border-t border-border pt-4">
          <div><h3 className="font-medium">Use a game file</h3>
            <p className="mt-1 text-xs text-text-secondary">In PreGame Review Studio, choose Download for Replay Studio.</p>
          </div>
          <Button variant="secondary" className="shrink-0" disabled={loading} onClick={() => void pick('file')}><FileDown size={15}/>Import JSON</Button>
        </div>
      </>}
      {game && link && <>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" onClick={() => { setLink(undefined); setError('') }}><ArrowLeft size={14}/>Games</Button>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-semibold">{game.teamName}{game.opponent && ' vs ' + game.opponent}</h3>
            <p className="truncate text-xs text-text-secondary">{[game.date, game.season, game.score].filter(Boolean).join(' · ')}</p>
          </div>
          <span className="inline-flex items-center gap-1 text-xs text-text-secondary"><Users size={14}/>{game.roster.length} {game.roster.length === 1 ? 'player' : 'players'} · {game.lines.length} {game.lines.length === 1 ? 'line or pair' : 'lines & pairs'} · {game.plays.length} {game.plays.length === 1 ? 'play' : 'plays'}</span>
        </div>
        {game.gameDayOnly && <p className="text-xs text-text-secondary">Game Day import includes logged events and explicit shifts. Review Studio moments, calculated shifts and saved sync points need the new PreGame export.</p>}
        {!ready && <section className="rounded-lg border border-border bg-surface-sunken p-5">
          <h3 className="font-semibold">Choose the game recording</h3>
          <p className="my-2 text-text-secondary">Open the original video from this computer or a connected drive. Your footage stays local.</p>
          <Button disabled={loading} onClick={() => void pick('video')}><Film size={16}/>Choose video</Button>
        </section>}
        {ready && <GameReview key={JSON.stringify([source,game.teamId,game.gameId,videoRevision])} initial={link} src={source}
          changeVideo={() => void pick('video')} finish={start => { done(start); toast('success', start === undefined ? 'Game linked to project' : 'PreGame clips added to Review') }}/>}
      </>}
      {error && <p role="alert" className="text-error">{error}</p>}
    </div>
  </Modal>
}
