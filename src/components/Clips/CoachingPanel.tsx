import { useEffect, useState } from 'react'
import { ChevronDown, Settings2, Users } from 'lucide-react'
import { Button, Kbd, toast } from '@/components/ui'
import { findCoachingPreset, parseCoachingHotkey, useCoachingStore } from '@/stores/coachingStore'
import { eventToBinding, useShortcutsStore } from '@/stores/shortcutsStore'
import { useTeamProfileStore } from '@/stores/teamProfileStore'
import { MAX_TAGS_PER_CLIP } from '@/utils/clipTags'
import CoachingSettings from './CoachingSettings'
import { markCoachingMoment } from './markMoment'
import { playerLabel, type RosterPlayer } from '@/utils/rosterImport'

export function PlayerPicker({ label, roster, selected, onToggle }: {
  label: string
  roster: RosterPlayer[]
  selected: string[]
  onToggle: (tag: string) => void
}) {
  if (roster.length === 0) return null

  return (
    <select
      aria-label={label}
      className="w-full rounded border border-border bg-surface-sunken px-1.5 py-1 text-xs text-text-secondary hover:text-text-primary"
      value=""
      onChange={(event) => onToggle(event.target.value)}
    >
      <option value="" disabled>{label}</option>
      {roster.map((player) => (
        <option value={player.tag} key={player.tag}>
          {selected.some((tag) => tag.toLowerCase() === player.tag.toLowerCase()) ? '✓ ' : ''}
          {playerLabel(player)}
        </option>
      ))}
    </select>
  )
}

export default function CoachingPanel() {
  const scopeVersion = useTeamProfileStore((state) => state.scopeVersion)
  return <CoachingControls key={scopeVersion} />
}

function CoachingControls() {
  const roster = useCoachingStore((s) => s.roster)
  const presets = useCoachingStore((s) => s.presets)
  const shortcutDefinitions = useShortcutsStore((s) => s.shortcuts)
  const [activePlayerTags, setActivePlayerTags] = useState<string[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const activePlayers = roster.filter((player) => activePlayerTags.includes(player.tag))
  const sortedPresets = [...presets].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || event.defaultPrevented) return
      if ((event.target instanceof HTMLElement && (
        event.target.isContentEditable || event.target.closest('input, textarea, select')
      )) || document.querySelector('[role="dialog"][aria-modal="true"]')) return

      const state = useCoachingStore.getState()
      const preset = findCoachingPreset(state.presets, eventToBinding(event))
      if (!preset) return
      event.preventDefault()
      const players = state.roster.filter((player) => activePlayerTags.includes(player.tag))
      markCoachingMoment(preset, players.map((player) => player.tag))
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [activePlayerTags])

  function toggleActivePlayer(tag: string) {
    if (activePlayerTags.includes(tag)) {
      setActivePlayerTags((current) => current.filter((active) => active !== tag))
      return
    }
    if (activePlayers.length >= MAX_TAGS_PER_CLIP - 1) {
      toast('info', `Use up to ${MAX_TAGS_PER_CLIP - 1} players per coaching clip`)
      return
    }
    setActivePlayerTags([...activePlayers.map((player) => player.tag), tag])
  }

  return (
    <>
      <details className="group border-b border-border-subtle px-3 py-2">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded text-xs text-text-secondary hover:text-text-primary">
          <Users className="h-3.5 w-3.5" />
          <span>Coaching</span>
          <ChevronDown className="ml-auto h-3.5 w-3.5 group-open:rotate-180" />
        </summary>
        <div className="mt-2 space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {sortedPresets.map((preset) => {
              const binding = parseCoachingHotkey(preset.hotkey ?? '')
              const conflict = binding && shortcutDefinitions.some(
                ({ binding: existing }) => existing.key === binding.key && !!existing.shift === !!binding.shift && !existing.ctrl && !existing.alt,
              )
              return (
                <Button
                  type="button"
                  key={preset.id}
                  size="sm"
                  variant="secondary"
                  onClick={() => markCoachingMoment(preset, activePlayers.map((player) => player.tag))}
                  title={`Mark ${preset.label} (−${preset.preRoll}s / +${preset.postRoll}s)${conflict ? ' · Shortcut unavailable' : preset.hotkey ? ` · ${preset.hotkey}` : ''}`}
                  aria-keyshortcuts={conflict ? undefined : preset.hotkey}
                  className="min-w-0 !h-auto flex-wrap justify-start gap-x-1.5 gap-y-0.5 !px-1.5 !py-1"
                >
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: preset.color }} />
                  <span className="min-w-0 truncate">{preset.label}</span>
                  {preset.hotkey && !conflict && <Kbd className="ml-auto shrink-0 !px-1 !text-[9px]">{preset.hotkey}</Kbd>}
                </Button>
              )
            })}
          </div>
          <PlayerPicker label="Players for coaching clips" roster={roster} selected={activePlayerTags} onToggle={toggleActivePlayer} />
          {activePlayers.length > 0 && (
            <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
              {activePlayers.map((player) => (
                <button type="button" key={player.tag} onClick={() => toggleActivePlayer(player.tag)} title={`Remove ${playerLabel(player)} from coaching clips`} className="max-w-full truncate rounded-full bg-accent-subtle px-1.5 py-0.5 text-[10px] text-text-primary">
                  {playerLabel(player)} ×
                </button>
              ))}
            </div>
          )}
          <Button type="button" size="sm" variant="ghost" className="!px-1 text-text-secondary" onClick={() => setShowSettings(true)}>
            <Settings2 className="h-3.5 w-3.5" /> Manage buttons and roster
          </Button>
        </div>
      </details>
      {showSettings && <CoachingSettings onClose={() => setShowSettings(false)} />}
    </>
  )
}
