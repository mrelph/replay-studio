import { useEffect, useRef, useState } from 'react'
import { Search, Star } from 'lucide-react'
import { Modal, Kbd } from '@/components/ui'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { ToolType } from '@/stores/toolStore'

export interface Command {
  label: string
  category: string
  shortcut?: string
  tool?: ToolType
  run: () => void
}

export default function CommandPalette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const selected = useRef<HTMLButtonElement>(null)
  const favorite = useWorkspaceStore(s => s.favorite)
  const pins = useWorkspaceStore(s => s.favorites)
  const words = query.trim().toLowerCase().split(/\s+/)
  const matches = commands.filter(c => {
    const text = [c.label, c.category, c.shortcut].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [index, query])
  const run = (command: Command) => {
    close()
    command.run()
  }
  return <Modal open onClose={close} title="Find a command">
    <div className="px-4 py-3">
      <label className="flex items-center border border-accent bg-surface-sunken rounded-lg text-text-secondary px-3 gap-2">
        <Search size={16} />
        <input autoFocus aria-label="Search commands" placeholder="Try player feedback, arrow or zoom…"
          value={query} onChange={e => { setQuery(e.target.value); setIndex(0) }}
          aria-activedescendant={matches[index] ? 'action-' + index : undefined}
          className="w-full text-sm text-text-primary py-3 bg-transparent outline-none"
          onKeyDown={e => {
            e.stopPropagation()
            if (!matches.length || e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
            } else if (e.key === 'Enter' && matches[index]) run(matches[index])
          }} />
      </label>
      <div className="my-2 max-h-[44vh] overflow-auto">
        {!matches.length && <p className="p-4 text-sm text-text-tertiary">No matching actions</p>}
        {matches.map((c, i) => {
          const tool = c.tool
          return <div key={c.category + c.label} className={'flex items-center rounded-md ' + (i === index ? 'bg-accent-subtle' : 'hover:bg-surface-sunken')}>
            <button id={'action-' + i} ref={i === index ? selected : null}
              className="flex flex-1 items-center gap-2 text-sm text-text-primary text-left p-2.5" onClick={() => run(c)}>
              {c.label}<span className="ml-auto text-text-tertiary text-xs">{c.category}</span>
              {c.shortcut && <Kbd>{c.shortcut}</Kbd>}
            </button>
            {tool && <button className="p-2 text-accent" aria-pressed={pins.includes(tool)}
              aria-label={'Favorite ' + c.label} title="Pin to drawing tools" onClick={() => favorite(tool)}>
              <Star size={15} fill={pins.includes(tool) ? 'currentColor' : 'none'} />
            </button>}
          </div>
        })}
      </div>
      <p className="text-xs text-text-tertiary">↑ ↓ to browse · Enter to run · Star a drawing tool to pin it</p>
    </div>
  </Modal>
}
