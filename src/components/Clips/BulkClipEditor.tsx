import { useState } from 'react'
import { Button, Select, toast } from '@/components/ui'
import { useClipStore, type BulkClipEdit } from '@/stores/clipStore'
import { CLIP_CLASSIFICATIONS } from '@/utils/clipLibrary'
import { MAX_NOTES_LENGTH, MAX_TAG_LENGTH } from '@/utils/clipTags'

export function BulkClipEditor({ selectedIds, visibleCount, onSelectAll, onClear }: {
  selectedIds: string[]
  visibleCount: number
  onSelectAll: () => void
  onClear: () => void
}) {
  const editClips = useClipStore((state) => state.editClips)
  const [kind, setKind] = useState<BulkClipEdit['kind']>('add-tag')
  const [value, setValue] = useState('')
  const [color, setColor] = useState('#3b82f6')
  const count = selectedIds.length
  const allSelected = visibleCount > 0 && count === visibleCount
  const isTag = kind === 'add-tag' || kind === 'remove-tag'

  function applyEdit(valueToApply: string) {
    const changed = editClips(selectedIds, { kind, value: valueToApply })
    if (!changed) toast('info', 'No selected clips changed')
    else if (changed === count) toast('success', `Updated ${changed} ${changed === 1 ? 'clip' : 'clips'}`)
    else toast('info', `Updated ${changed} of ${count} selected clips`)
    setValue('')
  }

  return (
    <form
      aria-label="Bulk edit clips"
      className="space-y-2 border-b border-border-subtle bg-surface-elevated px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault()
        applyEdit(kind === 'set-color' ? color : value)
      }}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <label className="flex items-center gap-1.5 text-text-secondary">
          <input
            type="checkbox"
            checked={allSelected}
            ref={(node) => { if (node) node.indeterminate = count > 0 && !allSelected }}
            onChange={allSelected ? onClear : onSelectAll}
            disabled={visibleCount === 0}
            className="accent-accent"
          />
          Select visible clips
        </label>
        <span aria-live="polite" className="text-text-secondary">{count} selected</span>
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <Select
          aria-label="Bulk edit operation"
          className="min-w-0 !px-1.5 !py-1 !text-xs"
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as BulkClipEdit['kind'])
            setValue('')
          }}
        >
          <option value="add-tag">Add tag</option>
          <option value="remove-tag">Remove tag</option>
          <option value="append-note">Append note</option>
          <option value="set-color">Set color</option>
        </Select>
        {kind === 'set-color' ? (
          <input type="color" aria-label="Bulk clip color" className="h-7 min-w-0 flex-1 rounded border border-border bg-surface-sunken" value={color} onChange={(event) => setColor(event.target.value)} />
        ) : (
          <input
            aria-label={isTag ? 'Bulk tag' : 'Note to append'}
            placeholder={isTag ? 'Tag' : 'Note'}
            value={value}
            maxLength={isTag ? MAX_TAG_LENGTH : MAX_NOTES_LENGTH}
            onChange={(event) => setValue(event.target.value)}
            className="h-7 min-w-0 flex-1 rounded border border-border bg-surface-sunken px-1.5 text-xs text-text-primary"
          />
        )}
        <Button type="submit" size="sm" className="shrink-0 !px-2" disabled={count === 0 || (kind !== 'set-color' && !value.trim())}>Apply</Button>
      </div>
      {isTag && (
        <div className="flex flex-wrap gap-1">
          {CLIP_CLASSIFICATIONS.map((tag) => (
            <Button key={tag} type="button" size="sm" variant="secondary" className="!h-6 !px-2 !text-[11px]" onClick={() => setValue(tag)}>{tag}</Button>
          ))}
        </div>
      )}
    </form>
  )
}
