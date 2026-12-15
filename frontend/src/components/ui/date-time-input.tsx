import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { displayLocalDateTime, formatLocalDateTime, parseDateTimeText } from '@/lib/dateTime'

interface DateTimeInputProps {
  // Canonical local time "YYYY-MM-DDTHH:mm:ss.SSS", or '' when empty. Older
  // "YYYY-MM-DDTHH:mm" values are read too.
  value: string
  // Receives the canonical form, or '' when the field is empty or the text is
  // not a valid time, so a caller never acts on a half-typed value.
  onChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
  className?: string
  // 'bare' drops the field's own border and background so it can sit inside a
  // compound control that draws them, like the Kafka range.
  variant?: 'default' | 'bare'
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

// A text field that takes typed or pasted time down to the millisecond, with a
// month calendar and hh:mm:ss.SSS fields behind the button. It replaces the
// browser's datetime-local, which stops at minutes in most browsers and looks
// different in each of them.
//
// The calendar is positioned inside the field's own box, not in a portal: a
// portal would sit outside a Radix dialog, and the dialog treats a click there
// as a click outside and closes.
export function DateTimeInput({ value, onChange, ariaLabel, disabled, className, variant = 'default' }: DateTimeInputProps) {
  const [text, setText] = useState(() => displayValue(value))
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  // The last value this field emitted. A value from outside (a cleared seek, a
  // restored tab) rewrites the text; our own echo does not, so typing an
  // invalid time is not wiped by the '' it reports.
  const emitted = useRef(value)

  useEffect(() => {
    if (value === emitted.current) return
    emitted.current = value
    setText(displayValue(value))
  }, [value])

  const emit = (next: string) => {
    emitted.current = next
    onChange(next)
  }

  const commit = (next: string) => {
    setText(displayLocalDateTime(next))
    emit(next)
  }

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    // Capture on window runs before a Radix dialog's own Escape listener on
    // the document, so Escape closes the calendar and leaves the dialog open.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const parsed = parseDateTimeText(text)
  const invalid = parsed === null

  return (
    <div ref={rootRef} className={cn('relative inline-flex', className)}>
      <input
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          emit(parseDateTimeText(event.target.value) ?? '')
        }}
        onBlur={() => {
          if (parsed) setText(displayLocalDateTime(parsed))
        }}
        placeholder="YYYY-MM-DD hh:mm:ss.SSS"
        aria-label={ariaLabel}
        aria-invalid={invalid}
        title={invalid ? 'Use YYYY-MM-DD hh:mm:ss.SSS, an ISO time with Z, or epoch milliseconds' : undefined}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        className={cn(
          'pr-8 font-mono text-xs tabular-nums text-foreground outline-none placeholder:text-muted-foreground/70 disabled:opacity-50',
          variant === 'bare'
            ? cn('h-7 w-[12.75rem] bg-transparent pl-1', invalid && 'text-destructive')
            : cn(
                'h-8 w-[15.5rem] rounded-sm border bg-background pl-2 focus:border-foreground/30',
                invalid ? 'border-destructive/70 focus:border-destructive' : 'border-border'
              )
        )}
      />
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        disabled={disabled}
        aria-label={`${ariaLabel}: open calendar`}
        aria-expanded={open}
        className={cn(
          'absolute right-1 flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50',
          variant === 'bare' ? 'top-0.5' : 'top-1',
          open && 'bg-muted text-foreground'
        )}
      >
        <CalendarDays className="h-3.5 w-3.5" />
      </button>

      {open && <CalendarPopover value={parsed || ''} onPick={commit} onDone={() => setOpen(false)} />}
    </div>
  )
}

function displayValue(value: string): string {
  if (value === '') return ''
  const parsed = parseDateTimeText(value)
  return displayLocalDateTime(parsed || value)
}

interface CalendarPopoverProps {
  value: string
  onPick: (value: string) => void
  onDone: () => void
}

function CalendarPopover({ value, onPick, onDone }: CalendarPopoverProps) {
  // Empty means "today at midnight" as the base for a first pick: choosing a
  // day should not silently carry the current wall-clock time with it.
  const current = value ? new Date(value) : null
  const base = current ?? startOfDay(new Date())
  const [month, setMonth] = useState(() => new Date(base.getFullYear(), base.getMonth(), 1))

  const today = startOfDay(new Date())
  const days = monthGrid(month)

  const withDay = (day: Date) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate(), base.getHours(), base.getMinutes(), base.getSeconds(), base.getMilliseconds())

  const withTime = (unit: TimeUnit, next: number) => {
    const date = new Date(base)
    if (unit === 'h') date.setHours(next)
    if (unit === 'm') date.setMinutes(next)
    if (unit === 's') date.setSeconds(next)
    if (unit === 'ms') date.setMilliseconds(next)
    onPick(formatLocalDateTime(date))
  }

  return (
    <div
      role="dialog"
      aria-label="Choose date and time"
      className="absolute left-0 top-full z-50 mt-1 w-[16.5rem] rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-md"
    >
      <div className="mb-2 flex items-center justify-between">
        <NavButton label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <ChevronLeft className="h-3.5 w-3.5" />
        </NavButton>
        <span className="text-xs font-medium">
          {month.toLocaleString('en', { month: 'long' })} <span className="tabular-nums">{month.getFullYear()}</span>
        </span>
        <NavButton label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <ChevronRight className="h-3.5 w-3.5" />
        </NavButton>
      </div>

      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map((day) => (
          <span key={day} className="pb-1 text-[10px] text-muted-foreground">
            {day}
          </span>
        ))}
        {days.map((day) => {
          const inMonth = day.getMonth() === month.getMonth()
          const selected = current !== null && sameDay(day, current)
          const isToday = sameDay(day, today)
          return (
            <button
              key={day.toISOString()}
              type="button"
              onClick={() => {
                onPick(formatLocalDateTime(withDay(day)))
                if (!inMonth) setMonth(new Date(day.getFullYear(), day.getMonth(), 1))
              }}
              aria-pressed={selected}
              aria-label={day.toDateString()}
              className={cn(
                'h-7 rounded-sm font-mono text-xs tabular-nums transition-colors',
                selected
                  ? 'bg-accent font-medium text-accent-foreground'
                  : cn('hover:bg-muted', inMonth ? 'text-foreground' : 'text-muted-foreground/50'),
                isToday && !selected && 'shadow-[inset_0_0_0_1px_hsl(var(--accent)/0.6)]'
              )}
            >
              {day.getDate()}
            </button>
          )
        })}
      </div>

      <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
        <span className="text-[11px] text-muted-foreground">Time</span>
        <div className="flex items-center font-mono text-xs text-muted-foreground">
          <TimeSegment unit="h" value={base.getHours()} onCommit={withTime} />:
          <TimeSegment unit="m" value={base.getMinutes()} onCommit={withTime} />:
          <TimeSegment unit="s" value={base.getSeconds()} onCommit={withTime} />.
          <TimeSegment unit="ms" value={base.getMilliseconds()} onCommit={withTime} />
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            const now = new Date()
            setMonth(new Date(now.getFullYear(), now.getMonth(), 1))
            onPick(formatLocalDateTime(now))
          }}
          className="rounded-sm px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          Now
        </button>
        <button
          type="button"
          onClick={onDone}
          className="rounded-sm border border-border px-2.5 py-1 text-xs transition-colors hover:bg-muted"
        >
          Done
        </button>
      </div>
    </div>
  )
}

type TimeUnit = 'h' | 'm' | 's' | 'ms'

const UNIT_MAX: Record<TimeUnit, number> = { h: 23, m: 59, s: 59, ms: 999 }
const UNIT_LABEL: Record<TimeUnit, string> = { h: 'Hours', m: 'Minutes', s: 'Seconds', ms: 'Milliseconds' }

// One field of hh:mm:ss.SSS. Typing is kept as text until Enter or blur, so
// "1" on the way to "15" does not jump the time. Arrow keys step and wrap.
function TimeSegment({ unit, value, onCommit }: { unit: TimeUnit; value: number; onCommit: (unit: TimeUnit, value: number) => void }) {
  const width = unit === 'ms' ? 3 : 2
  const shown = String(value).padStart(width, '0')
  const [draft, setDraft] = useState<string | null>(null)
  const max = UNIT_MAX[unit]

  const commitDraft = () => {
    if (draft === null) return
    setDraft(null)
    const next = Number.parseInt(draft, 10)
    if (!Number.isNaN(next)) onCommit(unit, Math.min(max, next))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      // The field may sit inside a form (the seek bar); Enter here sets the
      // time, it does not submit.
      event.preventDefault()
      commitDraft()
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const step = event.key === 'ArrowUp' ? 1 : -1
      setDraft(null)
      onCommit(unit, (value + step + max + 1) % (max + 1))
    }
  }

  return (
    <input
      value={draft ?? shown}
      onChange={(event) => setDraft(event.target.value.replace(/\D/g, '').slice(0, width))}
      onFocus={(event) => event.target.select()}
      onBlur={commitDraft}
      onKeyDown={onKeyDown}
      inputMode="numeric"
      aria-label={UNIT_LABEL[unit]}
      className={cn(
        'h-7 rounded-sm border border-border bg-background text-center tabular-nums text-foreground outline-none focus:border-foreground/30',
        unit === 'ms' ? 'w-10' : 'w-8'
      )}
    />
  )
}

function NavButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  )
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

// Six Monday-first weeks covering the month, padded with the neighbouring
// months' days so the grid never changes height while paging.
function monthGrid(month: Date): Date[] {
  const offset = (month.getDay() + 6) % 7
  return Array.from({ length: 42 }, (_, at) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + at))
}
