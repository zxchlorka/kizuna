import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { findConnection } from '@/lib/databaseConnection'
import { linkEndParts, linkSummary } from '@/lib/links'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'
import type { LinkRecord } from '@/types/api'

function useLinkConnection(connId: string) {
  return useConnectionStore((state) => findConnection(state.connections, connId))
}

interface EndNameProps {
  link: LinkRecord
  end: 'source' | 'target'
  value?: string | null
  wrap?: boolean
  /** No emphasis: the row is there to be read, not followed. */
  quiet?: boolean
}

// The icon carries the only colour: it says which kind of database opens. The
// object stands out and what it is found by steps back, because in one list
// the value repeats while the objects differ.
function EndName({ link, end, value, wrap, quiet }: EndNameProps) {
  const connection = useLinkConnection(end === 'target' ? link.target_conn_id : link.source_conn_id)
  const kind = end === 'target' ? link.target_kind : link.source_kind
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ConnectionTypeIcon type={connection ? connectionKind(connection) : kind} className="h-4 w-4 shrink-0" />
      <span className={cn('min-w-0 font-mono text-xs', wrap ? 'break-all' : 'truncate')}>
        {linkEndParts(link, end, value).map((part, index) => (
          <span key={index} className={part.main && !quiet ? 'text-foreground' : 'text-muted-foreground'}>
            {part.text}
          </span>
        ))}
      </span>
    </span>
  )
}

interface LinkEndProps extends EndNameProps {
  value: string | null
  /** Said in place of the connection when there is no value to open the link with. */
  missing?: string
}

/** Where following a link leads: the kind of database, the object, the connection. */
export function LinkEnd({ missing = 'no value', ...name }: LinkEndProps) {
  const { link, end, value } = name
  const connection = useLinkConnection(end === 'target' ? link.target_conn_id : link.source_conn_id)
  return (
    <span className="flex w-full min-w-0 items-center justify-between gap-6">
      <EndName {...name} />
      <span className="max-w-[12rem] shrink-0 truncate font-sans text-[11px] text-muted-foreground">
        {value === null ? missing : connection?.name}
      </span>
    </span>
  )
}

/**
 * Both ends of a link, for lists that show it without following it. Inside a
 * menu it stays quiet beside the rows that can be followed.
 */
export function LinkRoute({ link, here, wrap }: { link: LinkRecord; here: string; wrap?: boolean }) {
  const other = useLinkConnection(link.source_conn_id === here ? link.target_conn_id : link.source_conn_id)
  const connections = useConnectionStore((state) => state.connections)
  return (
    <span
      className="flex w-full min-w-0 items-center justify-between gap-6"
      title={linkSummary(link, (id) => findConnection(connections, id)?.name ?? id)}
    >
      <span className="flex min-w-0 items-center gap-2">
        <EndName link={link} end="source" wrap={wrap} quiet={!wrap} />
        <span className="shrink-0 text-muted-foreground">→</span>
        <EndName link={link} end="target" wrap={wrap} quiet={!wrap} />
      </span>
      <span className="max-w-[12rem] shrink-0 truncate font-sans text-[11px] text-muted-foreground">{other?.name}</span>
    </span>
  )
}
