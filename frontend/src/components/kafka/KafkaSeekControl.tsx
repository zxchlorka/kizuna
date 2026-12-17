import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, ChevronsUpDown, CornerRightDown, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DateTimeInput } from '@/components/ui/date-time-input'
import { formatLocalDateTime } from '@/lib/dateTime'
import type { KafkaSeek } from '@/stores/kafka'

interface KafkaSeekControlProps {
  seek: KafkaSeek
  partitionFilter: number | null
  // Coverage of the last response: how many scoped partitions had anything to
  // read, out of how many are scoped. Only meaningful to show for an offset seek
  // over several partitions — see the readout below.
  partitionsWindowed: number
  partitionsTotal: number
  disabled: boolean
  onApply: (seek: KafkaSeek) => void
}

type SeekMode = 'timestamp' | 'offset'

// Exported so the export dialog converts identically — the zone must be
// applied in one place or the two anchors disagree. The inputs speak local
// wall-clock with no zone, e.g. "2026-07-27T08:41:05.120". The API wants
// RFC3339, so these two conversions are the only place the browser's zone is
// applied — everything else stays RFC3339.
export function localInputToRfc3339(local: string): string {
  if (!local) return ''
  const parsed = new Date(local)
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString()
}

export function rfc3339ToLocalInput(rfc: string): string {
  if (!rfc) return ''
  const parsed = new Date(rfc)
  return Number.isNaN(parsed.getTime()) ? '' : formatLocalDateTime(parsed)
}

// The part of the log the tab reads. From is an inclusive floor and To an
// inclusive ceiling, each an offset or a time and each optional; Newest/Oldest
// beside it only decides which end paging starts from.
//
// An offset applies to every scoped partition. Offsets are per-partition
// identifiers, so one number lands inside only the partitions whose range
// contains it — on a topic whose partitions have drifted far apart that can be a
// handful out of dozens. That is a real answer, not an error, so the control
// allows it and reports the coverage instead of refusing the input.
export function KafkaSeekControl({
  seek,
  partitionFilter,
  partitionsWindowed,
  partitionsTotal,
  disabled,
  onApply,
}: KafkaSeekControlProps) {
  const from = useBoundDraft(seek.offset, seek.timestamp)
  const to = useBoundDraft(seek.toOffset ?? '', seek.toTimestamp ?? '')

  const active = [seek.offset, seek.timestamp, seek.toOffset ?? '', seek.toTimestamp ?? ''].some((part) => part !== '')
  // Only an offset spread over several partitions can partially miss; a single
  // partition or a time bound always resolves everywhere it applies.
  const offsetBound = seek.offset !== '' || (seek.toOffset ?? '') !== ''
  const showCoverage = offsetBound && partitionFilter === null && partitionsTotal > 1

  const next: KafkaSeek = { ...from.value(), ...renameTo(to.value()) }
  const reversed = boundsReversed(next)
  const empty = !Object.values(next).some((part) => part !== '')

  const apply = (event: FormEvent) => {
    event.preventDefault()
    if (disabled || reversed) return
    onApply(next)
  }

  const clear = () => {
    from.reset()
    to.reset()
    onApply({ offset: '', timestamp: '', toOffset: '', toTimestamp: '' })
  }

  return (
    // `contents`: the form adds no box of its own, so its parts wrap with the
    // rest of the toolbar one by one instead of dropping to a new line together.
    <form onSubmit={apply} className="contents">
      {/* One field for one idea: the range. Each bound picks its own form, so
          a time can start it and an offset can end it. */}
      <div
        role="group"
        aria-label="Read range"
        className={cn(
          'flex h-8 items-center rounded-md border bg-background transition-colors focus-within:border-foreground/30',
          reversed ? 'border-amber-500/60' : 'border-border'
        )}
      >
        <RangeBound label="From" draft={from} />
        <ArrowRight className="mx-1 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
        <RangeBound label="To" draft={to} />
        {active && (
          <button
            type="button"
            onClick={clear}
            disabled={disabled}
            aria-label="Clear range"
            title="Clear range"
            className="mr-1 flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="h-8 gap-1.5 text-xs"
        disabled={disabled || reversed || (empty && !active)}
      >
        <CornerRightDown className="h-3.5 w-3.5" />
        Apply
      </Button>

      {reversed && <span className="text-[11px] text-amber-600 dark:text-amber-400">From is after To</span>}

      {/* Coverage of an offset bound spread over several partitions. A partition
          whose range does not contain the number contributes nothing, so this is
          the difference between "the topic is quiet" and "that offset does not
          exist here". Amber once some partitions dropped out. */}
      {showCoverage && (
        <span
          className={cn(
            'font-mono text-[11px] tabular-nums',
            partitionsWindowed < partitionsTotal ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
          )}
          title="Partitions with records inside this range. The rest have nothing there."
        >
          {partitionsWindowed} of {partitionsTotal} partitions in range
        </span>
      )}
    </form>
  )
}

type BoundDraft = ReturnType<typeof useBoundDraft>

// The unapplied input of one bound. Re-synced when the applied value changes
// from elsewhere (a cleared range, a restored tab), so the inputs never show a
// point the reader is not using.
function useBoundDraft(offset: string, timestamp: string) {
  const [mode, setMode] = useState<SeekMode>(() => (offset ? 'offset' : 'timestamp'))
  const [offsetInput, setOffsetInput] = useState(offset)
  const [timeInput, setTimeInput] = useState(() => rfc3339ToLocalInput(timestamp))

  useEffect(() => {
    setOffsetInput(offset)
    setTimeInput(rfc3339ToLocalInput(timestamp))
    if (offset) setMode('offset')
    else if (timestamp) setMode('timestamp')
  }, [offset, timestamp])

  return {
    mode,
    setMode,
    offsetInput,
    setOffsetInput,
    timeInput,
    setTimeInput,
    // Only the visible form counts: text left in the hidden one is not applied.
    value: () =>
      mode === 'offset'
        ? { offset: offsetInput.trim(), timestamp: '' }
        : { offset: '', timestamp: localInputToRfc3339(timeInput) },
    reset: () => {
      setOffsetInput('')
      setTimeInput('')
    },
  }
}

function renameTo(bound: { offset: string; timestamp: string }) {
  return { toOffset: bound.offset, toTimestamp: bound.timestamp }
}

// Comparable only within one form: an offset and a time say nothing about each
// other's order until the broker resolves them.
function boundsReversed(seek: KafkaSeek): boolean {
  if (seek.offset !== '' && seek.toOffset) return Number(seek.offset) > Number(seek.toOffset)
  if (seek.timestamp !== '' && seek.toTimestamp) return Date.parse(seek.timestamp) > Date.parse(seek.toTimestamp)
  return false
}

function RangeBound({ label, draft }: { label: string; draft: BoundDraft }) {
  const other = draft.mode === 'timestamp' ? 'offset' : 'time'
  return (
    <div className="flex items-center pl-2">
      <span className="text-[11px] text-muted-foreground">{label}</span>

      {/* The form of this bound. Two options, so one click switches; the word
          on the button is the form in use. */}
      <button
        type="button"
        onClick={() => draft.setMode(draft.mode === 'timestamp' ? 'offset' : 'timestamp')}
        aria-label={`${label}: switch to ${other}`}
        title={`Switch to ${other}`}
        className="ml-1 flex h-6 items-center gap-0.5 rounded-sm px-1 text-[11px] text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
      >
        {draft.mode === 'timestamp' ? 'Time' : 'Offset'}
        <ChevronsUpDown className="h-3 w-3 text-muted-foreground" />
      </button>

      {draft.mode === 'offset' ? (
        <input
          value={draft.offsetInput}
          onChange={(event) => draft.setOffsetInput(event.target.value.replace(/[^\d]/g, ''))}
          placeholder="any"
          aria-label={`${label} offset`}
          inputMode="numeric"
          spellCheck={false}
          autoComplete="off"
          className="h-7 w-28 bg-transparent px-1 font-mono text-xs tabular-nums outline-none placeholder:text-muted-foreground/70"
        />
      ) : (
        <DateTimeInput value={draft.timeInput} onChange={draft.setTimeInput} ariaLabel={`${label} time`} variant="bare" />
      )}
    </div>
  )
}
