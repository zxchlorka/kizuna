import { ListTree } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { redisExtractChoices, redisSourceValue, type RedisSourceContext } from '@/lib/links'
import { cn } from '@/lib/utils'
import type { RedisExtract } from '@/types/api'

interface RedisValueChoicesProps {
  ctx: RedisSourceContext
  scope: string
  extract: RedisExtract
  onExtract: (extract: RedisExtract) => void
  field: string
  onField: (field: string) => void
  // Opens the JSON field tree for a string that holds JSON.
  onPickJsonField: () => void
}

// The ways this key can hand a value to the link, each with the value it gives
// right now: picking one is choosing a value you can see, not a mode by name.
export function RedisValueChoices({
  ctx,
  scope,
  extract,
  onExtract,
  field,
  onField,
  onPickJsonField,
}: RedisValueChoicesProps) {
  const choices = redisExtractChoices(ctx)
  const hashFields = ctx.hashRows.map((row) => String(row.field ?? '')).filter((name) => name !== '')
  const stars = scope.match(/\*/g)?.length ?? 0

  const label = (choice: RedisExtract) => {
    switch (choice) {
      case 'key_capture':
        return 'The * in the key'
      case 'value_field':
        return 'Field'
      case 'string_value':
        return 'Whole value'
      // Both read what is right-clicked later, not this click: the value shown
      // is what this click would give.
      case 'member':
        return ctx.type === 'redis_hash' ? 'Value you right-click, any field' : 'Element you right-click'
      case 'selection':
        return ctx.clicked?.field ? `Text you right-click in ${ctx.clicked.field}` : 'Text you right-click'
    }
  }

  // Why a choice gives nothing, in place of an empty value.
  const missing = (choice: RedisExtract) => {
    if (choice === 'key_capture') return stars !== 1 ? 'the pattern needs one *' : 'the pattern does not match this key'
    if (choice === 'value_field') return field ? 'no such field here' : 'pick a field'
    return 'empty'
  }

  return (
    <div role="radiogroup" aria-label="Value" className="flex min-w-0 flex-col gap-0.5">
      {choices.map((choice) => {
        const checked = choice === extract
        // A field is chosen per link, so only the checked row reads it.
        const value = redisSourceValue(choice, scope, choice === 'value_field' && !checked ? '' : field, ctx)
        const shownValue = choice === 'value_field' && !checked ? null : value
        return (
          <div
            key={choice}
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onExtract(choice)}
            onKeyDown={(event) => {
              if (event.key === ' ' || event.key === 'Enter') {
                event.preventDefault()
                onExtract(choice)
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const at = choices.indexOf(choice) + (event.key === 'ArrowDown' ? 1 : -1)
                const next = choices[(at + choices.length) % choices.length]
                onExtract(next)
                const group = event.currentTarget.parentElement
                requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
              }
            }}
            className={cn(
              'flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
              checked ? 'bg-secondary' : 'hover:bg-secondary/50'
            )}
          >
            <span
              className={cn(
                'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border',
                checked ? 'border-amber-500' : 'border-muted-foreground/50'
              )}
            >
              {checked && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
            </span>
            <span className={cn('shrink-0 text-xs', checked ? 'text-foreground' : 'text-muted-foreground')}>
              {label(choice)}
            </span>

            {choice === 'value_field' &&
              checked &&
              (ctx.type === 'redis_hash' ? (
                <Select value={field} onValueChange={onField}>
                  <SelectTrigger
                    className="h-6 w-auto min-w-[7rem] max-w-[12rem] gap-1 px-2 font-mono text-xs"
                    aria-label="Hash field"
                  >
                    <SelectValue placeholder="pick" />
                  </SelectTrigger>
                  <SelectContent>
                    {hashFields.map((name) => (
                      <SelectItem key={name} value={name} className="font-mono text-xs">
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <button
                  type="button"
                  onClick={onPickJsonField}
                  className="flex h-6 min-w-0 max-w-[12rem] items-center gap-1.5 rounded-sm border border-border bg-background px-2 font-mono text-xs transition-colors hover:bg-secondary"
                  aria-label="Pick the JSON field"
                >
                  <ListTree className="h-3 w-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{field || 'pick'}</span>
                </button>
              ))}

            {shownValue !== null ? (
              <span className="ml-auto min-w-0 truncate pl-2 font-mono text-xs text-foreground/80" title={shownValue}>
                {shownValue}
              </span>
            ) : (
              checked && (
                <span className="ml-auto shrink-0 pl-2 text-[11px] text-amber-600 dark:text-amber-400">
                  {missing(choice)}
                </span>
              )
            )}
          </div>
        )
      })}
    </div>
  )
}
