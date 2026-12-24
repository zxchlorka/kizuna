import { ArrowRight, Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { KeyCase } from '@/types/api'

interface KeyCasesProps {
  cases: KeyCase[]
  onChange: (cases: KeyCase[]) => void
}

const inputClass =
  'h-8 min-w-0 rounded-sm border bg-background px-2 font-mono text-xs outline-none placeholder:text-muted-foreground/60 focus:border-foreground/30'

/** A pattern somebody began and that cannot be saved yet. */
export function isUnfinishedCase({ value, pattern }: KeyCase): boolean {
  return pattern !== '' && (value === '' || pattern.split('*').length !== 2)
}

// One row per value of the field: what it says, and the key it opens.
export function KeyCases({ cases, onChange }: KeyCasesProps) {
  const patch = (index: number, change: Partial<KeyCase>) =>
    onChange(cases.map((item, at) => (at === index ? { ...item, ...change } : item)))
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      {/* Eight rows, then it scrolls: the buttons below must stay on a small screen. */}
      <div className="flex max-h-[18.5rem] w-full min-w-0 flex-col gap-1.5 overflow-y-auto">
        {cases.map((item, index) => (
          <div key={index} className="flex w-full min-w-0 items-center gap-2">
            <input
              value={item.value}
              onChange={(event) => patch(index, { value: event.target.value })}
              placeholder="value"
              aria-label="Value of the field"
              title={item.value}
              className={cn(inputClass, 'w-28 shrink-0 border-border')}
            />
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              value={item.pattern}
              onChange={(event) => patch(index, { pattern: event.target.value })}
              placeholder="no link"
              aria-label={`Key for ${item.value || 'this value'}`}
              aria-invalid={isUnfinishedCase(item)}
              title={isUnfinishedCase(item) ? 'Needs one * where the id goes' : item.pattern}
              className={cn(inputClass, 'flex-1', isUnfinishedCase(item) ? 'border-amber-500/70' : 'border-border')}
            />
            <button
              type="button"
              onClick={() => onChange(cases.filter((_, at) => at !== index))}
              aria-label={`Remove ${item.value || 'this value'}`}
              className="shrink-0 rounded-sm p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onChange([...cases, { value: '', pattern: '' }])}
        className="flex h-7 items-center gap-1.5 rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <Plus className="h-3.5 w-3.5" />
        Another value
      </button>
    </div>
  )
}
