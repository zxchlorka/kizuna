import { cn } from '@/lib/utils'

interface LayerToggleProps {
  label: string
  on: boolean
  lineClass: string
  onChange: (on: boolean) => void
}

/** Shows or hides one kind of lines. The sample line is also the legend. */
export function LayerToggle({ label, on, lineClass, onChange }: LayerToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      title={`${on ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
      className={cn(
        'flex h-8 items-center gap-2 rounded-md px-2 text-xs transition-colors duration-150 hover:bg-secondary',
        on ? 'text-foreground' : 'text-muted-foreground line-through'
      )}
    >
      <span className={cn('h-0.5 w-5 rounded-full', on ? lineClass : 'bg-border')} />
      {label}
    </button>
  )
}
