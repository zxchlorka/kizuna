import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { findConnection } from '@/lib/databaseConnection'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'

export function NodeIcon({ connId, className }: { connId: string; className?: string }) {
  const connection = useConnectionStore((state) => findConnection(state.connections, connId))
  return <ConnectionTypeIcon type={connectionKind(connection ?? {})} className={cn('h-4 w-4 shrink-0', className)} />
}
