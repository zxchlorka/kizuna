import { useNavigate } from 'react-router-dom'
import { LayoutGrid, Plus, X } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { confirmCloseConsoles } from '@/lib/sqlSessions'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'
import { tabPageId, useWorkspaceStore } from '@/stores/workspace'
import { findConnection } from '@/lib/databaseConnection'

interface ConnectionChipsProps {
  // Undefined on the connection list, which then shows as the active tab.
  activeId?: string
}

export function ConnectionChips({ activeId }: ConnectionChipsProps) {
  const navigate = useNavigate()
  const connections = useConnectionStore((state) => state.connections)
  const openConnectionIds = useWorkspaceStore((state) => state.openConnectionIds)
  const closeConnection = useWorkspaceStore((state) => state.closeConnection)

  // Only render chips for connections that still exist (a deleted connection's
  // chip silently drops out).
  const chips = openConnectionIds
    .map((id) => findConnection(connections, id))
    .filter((connection): connection is NonNullable<typeof connection> => Boolean(connection))

  const handleClose = (id: string) => {
    const pageTabs = useWorkspaceStore.getState().tabs.filter((tab) => tabPageId(tab) === id)
    if (!confirmCloseConsoles(pageTabs.map((tab) => tab.id))) {
      return
    }
    closeConnection(id)
    if (id !== activeId) {
      return
    }
    const remaining = openConnectionIds.filter((openId) => openId !== id)
    if (remaining.length > 0) {
      navigate(`/connections/${remaining[remaining.length - 1]}`)
    } else {
      navigate('/')
    }
  }

  // The connection list itself is a tab here, as a browser's new-tab page is:
  // "+" and Back both land on it, and the open connections stay in the strip.
  const onHome = activeId === undefined
  // Nothing open: the list is the whole app, not one tab among others.
  if (onHome && chips.length === 0) {
    return null
  }

  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-border bg-muted/10 px-2 py-1">
      {chips.map((connection) => {
        const isActive = connection.id === activeId
        return (
          <div
            key={connection.id}
            // Middle click closes, as on the tabs below.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault()
            }}
            onAuxClick={(event) => {
              if (event.button === 1) handleClose(connection.id)
            }}
            className={cn(
              'group flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-1 font-mono text-xs',
              isActive
                ? 'border-border bg-secondary text-foreground'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            )}
          >
            <button
              type="button"
              className="flex items-center gap-1.5"
              onClick={() => navigate(`/connections/${connection.id}`)}
            >
              <ConnectionTypeIcon type={connectionKind(connection)} className="h-3.5 w-3.5" />
              <span className="max-w-40 truncate">{connection.name}</span>
            </button>
            <button
              type="button"
              aria-label={`Close ${connection.name}`}
              className="rounded-sm p-0.5 text-muted-foreground opacity-60 hover:bg-muted hover:text-destructive group-hover:opacity-100"
              onClick={() => handleClose(connection.id)}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )
      })}

      {onHome ? (
        <div className="group flex shrink-0 items-center gap-1.5 rounded-sm border border-border bg-secondary px-2 py-1 text-xs text-foreground">
          <LayoutGrid className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Connections</span>
          <button
            type="button"
            aria-label="Close the connection list"
            className="rounded-sm p-0.5 text-muted-foreground opacity-60 hover:bg-muted hover:text-foreground group-hover:opacity-100"
            onClick={() => navigate(`/connections/${chips[chips.length - 1].id}`)}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          aria-label="Open another connection"
          title="Open another connection"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-foreground hover:bg-secondary"
          onClick={() => navigate('/')}
        >
          <Plus className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
