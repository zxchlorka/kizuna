import { ArrowLeft } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { useOpenKafkaEvent, type KafkaEventRef } from '@/hooks/useOpenLink'
import { findConnection } from '@/lib/databaseConnection'
import { useConnectionStore } from '@/stores/connections'

/** The way back to the Kafka message this tab was opened from. */
export function LinkOriginBar({ origin }: { origin: KafkaEventRef }) {
  const connection = useConnectionStore((state) => findConnection(state.connections, origin.connId))
  const openEvent = useOpenKafkaEvent()
  if (!connection) return null
  return (
    <button
      type="button"
      onClick={() => openEvent(origin)}
      title="Back to the message this was opened from"
      className="flex h-9 w-full shrink-0 items-center gap-2 border-b border-border px-4 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
      <ConnectionTypeIcon type="kafka" className="h-4 w-4 shrink-0" />
      <span className="min-w-0 truncate font-mono text-foreground">{origin.topic}</span>
      <span className="shrink-0 font-mono tabular-nums">
        partition {origin.partition}, offset {origin.offset}
      </span>
      <span className="ml-auto min-w-0 truncate text-[11px]">{connection.name}</span>
    </button>
  )
}
