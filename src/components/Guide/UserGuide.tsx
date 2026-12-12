import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, PlayCircle, Search, X } from 'lucide-react'
import { bindingToString, useShortcutsStore } from '@/stores/shortcutsStore'
import { useThemeStore } from '@/stores/themeStore'
import { followTimelineTime } from '@/utils/timelineViewport'
import { Button, Kbd } from '../ui'
import { findTopics, topics } from './topics'

function FollowExample() {
  const [follow, setFollow] = useState(true)
  const [time, setTime] = useState(17)
  const [view, setView] = useState({ start: 0, span: 20 })
  function seek(next: number) {
    setTime(next)
    if (follow) setView(followTimelineTime(view, next, 60))
  }
  return (
    <section aria-label="Follow example" className="rounded-xl bg-surface-sunken border border-border p-4 my-5">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-sm">Try Follow on a 60-second clip</h2>
        <Button size="sm" variant={follow ? 'primary' : 'secondary'} aria-pressed={follow}
          onClick={() => {
            if (!follow) setView(followTimelineTime(view, time, 60))
            setFollow(!follow)
          }}>Follow {follow ? 'on' : 'off'}</Button>
      </div>
      <p className="text-sm text-text-secondary my-3">Drag beyond 20 seconds. The shaded area shows the visible timeline. Turn Follow off and drag back.</p>
      <div className="relative h-9 flex items-center">
        <span className="absolute h-8 bg-accent-subtle border border-accent rounded pointer-events-none"
          style={{ left: view.start / 60 * 100 + '%', width: '33.3333%' }} />
        <input type="range" min="0" max="60" value={time} aria-label="Example playhead in seconds"
          className="relative w-full cursor-pointer accent-[var(--color-accent)]" onChange={e => seek(e.target.valueAsNumber)} />
      </div>
      <output className="mt-2 block text-xs text-text-secondary tabular-nums">Playhead {time}s · Visible range {view.start}–{view.start + view.span}s</output>
    </section>
  )
}

const chapters: [number, string][] = [
  [0, 'Start here'], [12.5, 'Mark a play'], [25.4, 'Trim and Follow'],
  [38.65, 'Draw a pass'], [52.55, 'Sequence'], [66.75, 'Camera'],
  [82.05, 'Reel builder'], [94.8, 'Preview and export'], [109.35, 'Save the project'],
]

export default function UserGuide() {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const video = useRef<HTMLVideoElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const article = useRef<HTMLElement>(null)
  const shortcuts = useShortcutsStore(state => state.shortcuts)
  const results = findTopics(query)
  const selected = page < 0 ? null : topics[page]
  const go = (index: number) => {
    setPage(index)
    article.current?.scrollTo(0, 0)
    article.current?.focus()
  }
  useEffect(() => {
    document.title = 'Replay Studio User Guide'
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        input.current?.select()
      }
      if (event.key === 'Escape') {
        if (input.current?.value) { setQuery(''); input.current.focus() }
        else window.close()
      }
    }
    function refresh() {
      void useShortcutsStore.persist.rehydrate()
      void useThemeStore.persist.rehydrate()
    }
    window.addEventListener('storage', refresh)
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('storage', refresh)
    }
  }, [])
  return (
    <div className="grid h-screen grid-cols-[215px_minmax(0,1fr)] lg:grid-cols-[268px_minmax(0,1fr)] bg-surface-base text-text-primary">
      <aside className="bg-surface-sunken border-r border-border flex flex-col min-h-0">
        <div className="p-4 space-y-4">
          <div className="flex gap-2 items-center font-semibold"><BookOpen size={20} className="text-accent" /> User Guide</div>
          <div className="relative flex items-center">
            <Search size={15} className="absolute left-2 text-text-secondary" />
            <input ref={input} className="w-full pl-8 pr-7 py-2 bg-surface-elevated border border-border rounded-lg text-sm focus:outline-accent" aria-label="Search guide" placeholder="Search guide" value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && results.length) go(topics.indexOf(results[0])) }} />
            {query && <button className="absolute right-2" aria-label="Clear search" onClick={() => { setQuery(''); input.current?.focus() }}><X size={15} /></button>}
          </div>
          <Button size="sm" variant={page === -1 ? 'primary' : 'secondary'} className="w-full !py-2" onClick={() => go(-1)}><PlayCircle size={16} /> Watch tutorial</Button>
        </div>
        <nav aria-label="Guide topics" className="overflow-y-auto px-2 pb-4">
          <p role="status" className="text-xs px-2 pb-2 text-text-secondary">{query ? results.length + ' matching topics' : 'Contents'}</p>
          {results.map(topic => <button key={topic.title} aria-current={topic === selected ? 'page' : undefined}
            className={`block text-left rounded-md w-full py-2 px-2 text-[13px] leading-5 hover:bg-surface-elevated ${topic === selected ? 'bg-accent-subtle text-accent font-semibold' : 'text-text-secondary'}`}
            onClick={() => go(topics.indexOf(topic))}>{topic.title}</button>)}
          {!results.length && <p className="text-sm text-text-secondary p-2">Try “Follow”, “voice” or “reel”.</p>}
        </nav>
      </aside>
      <main ref={article} tabIndex={-1} className="overflow-y-auto select-text outline-none">
        <div className="max-w-3xl mx-auto px-6 md:px-10 py-8">
          <div className="flex items-center justify-between text-xs text-text-secondary">
            <span className="uppercase tracking-widest font-semibold">Replay Studio</span>
            <span>{selected ? (page + 1) + ' / ' + topics.length : 'Video tutorial'}</span>
          </div>
          {selected ? <>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight">{selected.title}</h1>
            <p className="mt-3 leading-6 text-text-secondary">{selected.intro}</p>
            {selected.title === 'Timeline and Follow' && <FollowExample />}
            <ol className="my-6 space-y-5">
              {selected.steps.map(([heading, body], index) => <li key={heading} className="flex gap-3">
                <span className="shrink-0 grid place-items-center text-xs font-semibold rounded-full bg-accent-subtle text-accent w-6 h-6">{index + 1}</span>
                <div><h2 className="font-semibold leading-6">{heading}</h2>
                  <p className="mt-1 text-sm leading-[1.6] text-text-secondary">{body}</p></div>
              </li>)}
            </ol>
            <p className="text-sm leading-relaxed border-l-2 border-accent pl-4 mb-6">{selected.tip}</p>
            {!!selected.keys.length && <section>
              <h2 className="font-semibold text-sm mb-2">Your shortcuts</h2>
              {selected.keys.map(action => {
                const shortcut = shortcuts.find(s => s.action === action)
                return shortcut && <div key={action} className="flex items-center justify-between gap-3 py-2 border-t border-border-subtle text-sm text-text-secondary">
                  {shortcut.label}<Kbd className="whitespace-nowrap">{bindingToString(shortcut.binding)}</Kbd>
                </div>
              })}
            </section>}
          </> : <>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight">From game to teaching reel</h1>
            <p className="my-4 text-text-secondary">Follow a breakout from the first mark to the finished MP4. The example uses a practice rink.</p>
            <video ref={video} className="w-full aspect-video bg-black rounded-lg" aria-label="Replay Studio training video" src="./training.mp4" controls preload="metadata" />
            <p className="text-sm text-text-secondary mt-4">Use full screen to see the controls up close. Pause at any step and try it in your own project.</p>
            <h2 className="font-semibold mt-5 mb-2">Jump to a chapter</h2>
            <div className="grid md:grid-cols-2 gap-1">
              {chapters.map(([seconds, name]) => <button key={name} className="rounded-md flex items-center text-left gap-3 px-2 py-2 text-sm hover:bg-surface-elevated"
                onClick={() => {
                  const player = video.current
                  if (!player) return
                  player.currentTime = seconds
                  player.scrollIntoView({ block: 'nearest' })
                  void player.play().catch(() => player.focus())
                }}>
                <span className="tabular-nums text-accent">{Math.floor(seconds / 60)}:{String(Math.floor(seconds % 60)).padStart(2, '0')}</span>{name}
              </button>)}
            </div>
          </>}
          <footer className="mt-8 border-t border-border pt-4 flex gap-3 justify-between items-center text-sm">
            {page > 0 ? <Button variant="ghost" size="sm" onClick={() => go(page - 1)}><ArrowLeft size={15} /> Back</Button> : <span />}
            {page < topics.length - 1 && <Button size="sm" variant="secondary" onClick={() => go(page + 1)}>{topics[page + 1].title}<ArrowRight size={15} /></Button>}
          </footer>
        </div>
      </main>
    </div>
  )
}
