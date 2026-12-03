import { useState } from 'react'
import { Activity, FolderInput, Lock, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind, type ConnectionKind } from '@/lib/connectionKind'
import { DeleteConnectionDialog } from '@/components/DeleteConnectionDialog'
import { MoveToFolderItems } from '@/components/folders/MoveToFolderItems'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { getConnectionTagClass } from '@/lib/connectionTags'
import { cn } from '@/lib/utils'
import { isConnectionHealthStale, useConnectionHealthStore } from '@/stores/connectionHealth'
import { useConnectionStore } from '@/stores/connections'
import { useLinksStore } from '@/stores/links'
import { useToastStore } from '@/stores/toast'
import type { Connection } from '@/types/api'

interface ConnectionCardProps {
  connection: Connection
  onDelete: (id: string) => Promise<void>
  onEdit: (connection: Connection) => void
}

const KIND_LABELS: Record<ConnectionKind, string> = {
  postgres: 'Postgres',
  redis: 'Redis',
  dragonfly: 'Dragonfly',
  kafka: 'Kafka',
}

const ACTION_BUTTON =
  'rounded-md p-1.5 text-muted-foreground opacity-0 transition-[color,background-color,opacity] duration-150 group-hover:opacity-100 focus-visible:opacity-100 disabled:pointer-events-none disabled:opacity-40'

export function ConnectionCard({ connection, onDelete, onEdit }: ConnectionCardProps) {
  const kind = connectionKind(connection)
  const navigate = useNavigate()
  const pushToast = useToastStore((state) => state.push)
  const healthEntry = useConnectionHealthStore((state) => state.entries[connection.id])
  const refreshHealth = useConnectionHealthStore((state) => state.refresh)
  const moveToFolder = useConnectionStore((state) => state.moveToFolder)
  const [retesting, setRetesting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  // Undefined until the links store has loaded, so the dialog can tell "no links"
  // apart from "not known yet" and never claims zero on unloaded data.
  const affectedLinkCount = useLinksStore((state) =>
    state.loaded
      ? state.links.filter(
          (link) => link.source_conn_id === connection.id || link.target_conn_id === connection.id
        ).length
      : undefined
  )

  const handleOpen = async () => {
    if (deleting || retesting) {
      return
    }

    navigate(`/connections/${connection.id}`)
    if (isConnectionHealthStale(healthEntry)) {
      void refreshHealth(connection.id).catch(() => {
        // The page navigation should not be blocked by background health refresh failures.
      })
    }
  }

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (deleting) {
      return
    }
    setDeleteDialogOpen(true)
  }

  const handleDeleteConfirm = async () => {
    setDeleting(true)
    try {
      await onDelete(connection.id)
      setDeleteDialogOpen(false)
    } catch (error) {
      pushToast({
        tone: 'error',
        title: 'Delete failed',
        message: (error as Error).message,
      })
    } finally {
      setDeleting(false)
    }
  }

  const handleEdit = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (deleting) {
      return
    }
    onEdit(connection)
  }

  const handleRetest = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (retesting || deleting) {
      return
    }

    setRetesting(true)
    void refreshHealth(connection.id, { force: true })
      .catch((error) => {
        pushToast({
          tone: 'error',
          title: 'Connection test failed',
          message: (error as Error).message,
        })
      })
      .finally(() => {
        setRetesting(false)
      })
  }

  const healthStatus = healthEntry?.status ?? 'unknown'
  const checking = healthEntry?.checking ?? false
  const latencyLabel = healthEntry?.latencyMs ? `${healthEntry.latencyMs} ms` : null
  const statusLabel = (() => {
    if (checking && healthStatus === 'healthy' && latencyLabel) {
      return latencyLabel
    }
    if (checking && healthStatus === 'unhealthy') {
      return 'retrying'
    }
    if (checking) {
      return 'checking'
    }
    if (healthStatus === 'healthy') {
      return latencyLabel ?? 'online'
    }
    if (healthStatus === 'unhealthy') {
      return 'offline'
    }
    return 'unknown'
  })()

  const tags = connection.tags ?? []
  // Kafka has no single host: show the bootstrap brokers instead of an empty ":0/".
  const address =
    connection.type === 'kafka'
      ? (connection.kafka_config?.brokers ?? []).join(', ')
      : `${connection.host}:${connection.port}/${String(connection.database ?? 0)}`
  const detailLabel = connection.username || ''

  return (
    <>
      <div
        onClick={() => void handleOpen()}
        className={cn(
          'group relative flex h-full min-h-40 cursor-pointer select-none flex-col justify-between rounded-lg border border-border bg-card p-4',
          'transition-colors duration-150 hover:border-foreground/20 hover:bg-secondary/40'
        )}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background">
            <ConnectionTypeIcon type={kind} className="h-4 w-4" />
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium leading-5 text-foreground">{connection.name}</p>
            <p className="truncate font-mono text-xs leading-5 text-muted-foreground" title={address}>
              {address}
            </p>
            {detailLabel && <p className="truncate font-mono text-xs leading-5 text-muted-foreground">{detailLabel}</p>}
          </div>

          <div className="-mr-1.5 -mt-1 flex shrink-0 items-center">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  onClick={(e) => e.stopPropagation()}
                  disabled={deleting}
                  className={cn(ACTION_BUTTON, 'hover:bg-secondary hover:text-foreground data-[state=open]:opacity-100')}
                  title="Move to folder"
                >
                  <FolderInput className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              {/* The menu is portalled, but React still bubbles its clicks to the card. */}
              <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuLabel className="text-xs text-muted-foreground">Move to</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <MoveToFolderItems
                  currentFolderId={connection.folder_id ?? ''}
                  onMove={(folderId) =>
                    void moveToFolder(connection.id, folderId).catch((error) =>
                      pushToast({ tone: 'error', title: 'Move failed', message: (error as Error).message })
                    )
                  }
                />
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              onClick={handleEdit}
              disabled={deleting}
              className={cn(ACTION_BUTTON, 'hover:bg-secondary hover:text-foreground')}
              title="Edit connection"
            >
              <Pencil className="h-4 w-4" />
            </button>

            <button
              onClick={handleDeleteClick}
              disabled={deleting}
              className={cn(ACTION_BUTTON, 'hover:bg-destructive/10 hover:text-destructive')}
              title={deleting ? 'Deleting' : 'Delete'}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 pl-11">
            {tags.map((tag) => (
              <span key={tag} className={cn('rounded-sm border px-1.5 py-0.5 text-xs leading-4', getConnectionTagClass(tag))}>
                {tag}
              </span>
            ))}
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <span>{KIND_LABELS[kind]}</span>
            {connection.read_only && (
              <span className="inline-flex items-center gap-1" title="Read-only">
                <Lock className="h-3 w-3" />
                read-only
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 font-mono tabular-nums text-muted-foreground">
              <span
                aria-hidden
                className={cn(
                  'h-2 w-2 rounded-full transition-colors',
                  healthStatus === 'healthy' && 'bg-green-500',
                  healthStatus === 'unhealthy' && 'bg-red-500',
                  healthStatus === 'unknown' && 'bg-muted-foreground/40'
                )}
              />
              {statusLabel}
            </span>
            <button
              onClick={handleRetest}
              className={cn(
                'rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground',
                (retesting || deleting) && 'pointer-events-none opacity-50'
              )}
              title="Re-test connection"
              aria-label="Re-test connection"
            >
              {checking || retesting ? <Activity className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      <DeleteConnectionDialog
        open={deleteDialogOpen}
        connectionName={connection.name}
        deleting={deleting}
        linkCount={affectedLinkCount}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={handleDeleteConfirm}
      />
    </>
  )
}
