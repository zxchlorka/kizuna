import { useNavigate } from 'react-router-dom'
import { LayoutGrid, Plus, ScanSearch, Waypoints, X } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { confirmCloseConsoles } from '@/lib/sqlSessions'
import { cn } from '@/lib/utils'
import { investigationPath, placeText } from '@/lib/investigate'
import { useInvestigationStore } from '@/stores/investigation'
import { useConnectionStore } from '@/stores/connections'
import { useLinkMapStore } from '@/stores/linkMap'
import { tabPageId, useWorkspaceStore } from '@/stores/workspace'
import { findConnection } from '@/lib/databaseConnection'

interface ConnectionChipsProps {
  // Undefined on the connection list, which then shows as the active tab.
  activeId?: string
  // The investigation is on screen, which is a tab of its own.
  investigating?: boolean
  // So is the map.
  onMap?: boolean
}

export function ConnectionChips({ activeId, investigating = false, onMap = false }: ConnectionChipsProps) {
  const navigate = useNavigate()
  const connections = useConnectionStore((state) => state.connections)
  const openConnectionIds = useWorkspaceStore((state) => state.openConnectionIds)
  const query = useInvestigationStore((state) => state.query)
  const closeInvestigation = useInvestigationStore((state) => state.close)
  const closeConnection = useWorkspaceStore((state) => state.closeConnection)
  const mapPath = useLinkMapStore((state) => state.path)
  const setMapPath = useLinkMapStore((state) => state.setPath)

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

  const leaveTo = (left: typeof chips) => navigate(left.length > 0 ? `/connections/${left[left.length - 1].id}` : '/')
  const handleCloseInvestigation = () => {
    closeInvestigation()
    if (investigating) leaveTo(chips)
  }
  const handleCloseMap = () => {
    setMapPath(null)
    if (onMap) leaveTo(chips)
  }

  // The connection list itself is a tab here, as a browser's new-tab page is:
  // "+" and Back both land on it, and the open connections stay in the strip.
  const onHome = activeId === undefined && !investigating && !onMap
  // Nothing open: the list is the whole app, not one tab among others.
  if (onHome && chips.length === 0 && !query && !mapPath) {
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

      {query && (
        <div
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault()
          }}
          onAuxClick={(event) => {
            if (event.button === 1) handleCloseInvestigation()
          }}
          className={cn(
            'group flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-1 font-mono text-xs',
            investigating
              ? 'border-border bg-secondary text-foreground'
              : 'border-border bg-background text-muted-foreground hover:text-foreground'
          )}
        >
          <button
            type="button"
            className="flex items-center gap-1.5"
            title={`Investigate ${placeText(query.start)} = ${query.value}`}
            onClick={() => navigate(investigationPath(query))}
          >
            <ScanSearch className="h-3.5 w-3.5" />
            <span className="max-w-40 truncate">{query.value}</span>
          </button>
          <button
            type="button"
            aria-label="Close the investigation"
            className="rounded-sm p-0.5 text-muted-foreground opacity-60 hover:bg-muted hover:text-destructive group-hover:opacity-100"
            onClick={handleCloseInvestigation}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {(mapPath || onMap) && (
        <div
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault()
          }}
          onAuxClick={(event) => {
            if (event.button === 1) handleCloseMap()
          }}
          className={cn(
            'group flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-1 text-xs',
            onMap
              ? 'border-border bg-secondary text-foreground'
              : 'border-border bg-background text-muted-foreground hover:text-foreground'
          )}
        >
          <button
            type="button"
            className="flex items-center gap-1.5"
            onClick={() => mapPath && !onMap && navigate(mapPath)}
          >
            <Waypoints className="h-3.5 w-3.5" />
            <span>Map</span>
          </button>
          <button
            type="button"
            aria-label="Close the map"
            className="rounded-sm p-0.5 text-muted-foreground opacity-60 hover:bg-muted hover:text-destructive group-hover:opacity-100"
            onClick={handleCloseMap}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {onHome ? (
        <div className="group flex shrink-0 items-center gap-1.5 rounded-sm border border-border bg-secondary px-2 py-1 text-xs text-foreground">
          <LayoutGrid className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Connections</span>
          <button
            type="button"
            aria-label="Close the connection list"
            className="rounded-sm p-0.5 text-muted-foreground opacity-60 hover:bg-muted hover:text-foreground group-hover:opacity-100"
            onClick={() =>
              chips.length > 0 ? leaveTo(chips) : navigate(query ? investigationPath(query) : (mapPath ?? '/'))
            }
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
