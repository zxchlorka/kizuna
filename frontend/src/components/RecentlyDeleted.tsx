import { useEffect, useState } from 'react'
import { ChevronRight, RotateCcw, Trash2 } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { restoreConnection } from '@/lib/connectionDeletion'
import { connectionKind } from '@/lib/connectionKind'
import { getConnectionTagClass } from '@/lib/connectionTags'
import { daysLeft, remainingShare, timeAgo } from '@/lib/trashTime'
import { cn } from '@/lib/utils'
import { useToastStore } from '@/stores/toast'
import { useTrashStore, type TrashEntry } from '@/stores/trash'

const CONFIRM_MS = 3000

/**
 * Deleted connections the server still keeps. Collapsed by default: right after
 * a delete the Undo toast is the way back, this is for the days after.
 */
export function RecentlyDeleted() {
  const items = useTrashStore((state) => state.items)
  const fetchTrash = useTrashStore((state) => state.fetch)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void fetchTrash().catch(() => {})
  }, [fetchTrash])

  if (items.length === 0) {
    return null
  }

  return (
    <section className="mt-10 border-t border-border/60 pt-4" aria-label="Recently deleted connections">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="group flex w-full items-center gap-2 text-left font-mono text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-200', open && 'rotate-90')} />
        Recently deleted
        <span className="rounded-sm border border-border px-1.5 tabular-nums">{items.length}</span>
        <span className="ml-auto text-[11px] opacity-70">Kept for 30 days, then deleted for good</span>
      </button>

      {open && (
        <ul className="mt-3 divide-y divide-border/60 rounded-sm border border-border/80">
          {items.map((item) => (
            <TrashRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  )
}

function TrashRow({ item }: { item: TrashEntry }) {
  const purge = useTrashStore((state) => state.purge)
  const pushToast = useToastStore((state) => state.push)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const now = new Date()
  const left = daysLeft(item.purge_at, now)

  useEffect(() => {
    if (!confirming) return
    const timer = window.setTimeout(() => setConfirming(false), CONFIRM_MS)
    return () => window.clearTimeout(timer)
  }, [confirming])

  const restore = async () => {
    setBusy(true)
    await restoreConnection(item.id, item.name)
    setBusy(false)
  }

  // Two clicks instead of a dialog: the row itself says what happens next.
  const deleteForever = async () => {
    if (!confirming) {
      setConfirming(true)
      return
    }
    setBusy(true)
    try {
      await purge(item.id)
      pushToast({ tone: 'success', title: `Deleted ${item.name} for good` })
    } catch (error) {
      pushToast({ tone: 'error', title: 'Delete failed', message: (error as Error).message })
      setBusy(false)
    }
  }

  return (
    <li className="relative flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
      <ConnectionTypeIcon type={connectionKind({ type: item.type, redis_config: { flavor: item.flavor } })} className="h-4 w-4 shrink-0 opacity-70" />
      <span className="min-w-0 truncate font-mono text-sm text-foreground/80">{item.name}</span>
      {item.tags?.map((tag) => (
        <span
          key={tag}
          className={cn('rounded-sm border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em]', getConnectionTagClass(tag))}
        >
          {tag}
        </span>
      ))}
      <span className="text-[11px] text-muted-foreground">
        Deleted {timeAgo(item.deleted_at, now)}
        {item.links > 0 && `, with ${item.links} ${item.links === 1 ? 'link' : 'links'}`}. {left === 1 ? 'Last day' : `${left} days left`}
      </span>

      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void restore()}
          className="flex h-7 items-center gap-1.5 rounded-sm border border-amber-500/40 bg-amber-500/8 px-2.5 font-mono text-xs text-amber-500 transition-colors hover:border-amber-500/70 hover:bg-amber-500/15 disabled:opacity-50"
        >
          <RotateCcw className="h-3 w-3" />
          Restore
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void deleteForever()}
          className={cn(
            'flex h-7 items-center gap-1.5 rounded-sm border px-2.5 font-mono text-xs transition-colors disabled:opacity-50',
            confirming
              ? 'border-destructive/60 bg-destructive/10 text-destructive'
              : 'border-transparent text-muted-foreground hover:text-destructive'
          )}
        >
          <Trash2 className="h-3 w-3" />
          {confirming ? 'Click again to delete' : 'Delete forever'}
        </button>
      </div>

      {/* Time left before the purge, as a share of the 30 days. */}
      <span
        aria-hidden
        className="absolute bottom-0 left-0 h-px bg-amber-500/50"
        style={{ width: `${remainingShare(item.deleted_at, item.purge_at, now) * 100}%` }}
      />
    </li>
  )
}
