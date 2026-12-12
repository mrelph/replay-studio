import { X } from 'lucide-react'
import { hashTagColorClass } from '@/utils/clipTags'

interface TagChipProps {
  tag: string
  label?: string
  /** Renders as a toggle button (filter/sticky-tag pickers) instead of a static chip. */
  onClick?: () => void
  active?: boolean
  onRemove?: () => void
}

/** A small, subtly-colored (hashed by tag) chip; either static, removable, or a toggle button. */
export function TagChip({ tag, label = tag, onClick, active, onRemove }: TagChipProps) {
  const classes = `inline-flex max-w-full items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-medium leading-none transition-colors ${hashTagColorClass(tag)} ${
    active ? 'ring-1 ring-accent' : ''
  }`

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={!!active} className={classes} title={label}>
        <span className="truncate">{label}</span>
      </button>
    )
  }

  return (
    <span className={classes} title={label}>
      <span className="truncate">{label}</span>
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          aria-label={`Remove tag ${label}`}
          className="shrink-0 hover:opacity-70"
        >
          <X className="w-2.5 h-2.5" />
        </button>
      )}
    </span>
  )
}
