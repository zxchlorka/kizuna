const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Whole days until the entry is purged, counting a started day as one. */
export function daysLeft(purgeAt: string, now: Date): number {
  return Math.max(0, Math.ceil((Date.parse(purgeAt) - now.getTime()) / DAY))
}

/** How long ago the connection was deleted, in the words a person uses. */
export function timeAgo(iso: string, now: Date): string {
  const elapsed = now.getTime() - Date.parse(iso)
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`
  const days = Math.floor(elapsed / DAY)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

/** Share of the retention still left: 1 right after the delete, 0 at the purge. */
export function remainingShare(deletedAt: string, purgeAt: string, now: Date): number {
  const start = Date.parse(deletedAt)
  const span = Date.parse(purgeAt) - start
  if (span <= 0) return 0
  return Math.min(1, Math.max(0, 1 - (now.getTime() - start) / span))
}
