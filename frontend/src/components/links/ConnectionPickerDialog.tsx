import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Folder as FolderIcon, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { ConnectionTypeTabs, type ConnectionTypeFilter } from '@/components/ConnectionTypeTabs'
import { connectionKind } from '@/lib/connectionKind'
import { buildFolderTree, folderPath, type FolderNode } from '@/lib/connectionFolders'
import { connectionAddress, searchConnections } from '@/lib/connectionSearch'
import { getConnectionTagClass } from '@/lib/connectionTags'
import { cn } from '@/lib/utils'
import { useFoldersStore } from '@/stores/folders'
import type { Connection } from '@/types/api'

interface ConnectionPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  connections: Connection[]
  value: string
  onChange: (id: string) => void
}

// One line of the list: a folder heading or a connection.
type Row =
  | { kind: 'folder'; node: FolderNode; depth: number; open: boolean }
  | { kind: 'connection'; connection: Connection; depth: number; folder?: string }

// The connection list page in small: the same type tabs and folders, with a
// search that flattens the folders into ranked matches. Picking a connection
// closes it.
export function ConnectionPickerDialog({
  open,
  onOpenChange,
  title,
  connections,
  value,
  onChange,
}: ConnectionPickerDialogProps) {
  const folders = useFoldersStore((state) => state.folders)
  const foldersLoaded = useFoldersStore((state) => state.loaded)
  const fetchFolders = useFoldersStore((state) => state.fetch)
  const [type, setType] = useState<ConnectionTypeFilter>('all')
  const [query, setQuery] = useState('')
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  // Opened straight from a data page, the list page never loaded the folders.
  useEffect(() => {
    if (open && !foldersLoaded) void fetchFolders().catch(() => undefined)
  }, [open, foldersLoaded, fetchFolders])
  useEffect(() => {
    if (open) {
      setQuery('')
      setType('all')
    }
  }, [open])

  const counts = useMemo(
    () => ({
      all: connections.length,
      postgres: connections.filter((c) => c.type === 'postgres').length,
      redis: connections.filter((c) => c.type === 'redis').length,
      kafka: connections.filter((c) => c.type === 'kafka').length,
    }),
    [connections]
  )

  const rows = useMemo<Row[]>(() => {
    const ofType = type === 'all' ? connections : connections.filter((c) => c.type === type)
    if (query.trim()) {
      const pathOf = (c: Connection) => folderPath(folders, c.folder_id).join(' / ')
      return searchConnections(ofType, query, pathOf).map((connection) => ({
        kind: 'connection',
        connection,
        depth: 0,
        folder: pathOf(connection),
      }))
    }
    const tree = buildFolderTree(folders, ofType, () => true)
    const out: Row[] = []
    const walk = (nodes: FolderNode[], depth: number) => {
      for (const node of nodes) {
        const isOpen = !closed.has(node.folder.id)
        out.push({ kind: 'folder', node, depth, open: isOpen })
        if (!isOpen) continue
        walk(node.children, depth + 1)
        for (const connection of node.connections) out.push({ kind: 'connection', connection, depth: depth + 1 })
      }
    }
    walk(tree.children, 0)
    for (const connection of tree.connections) out.push({ kind: 'connection', connection, depth: 0 })
    return out
  }, [connections, folders, type, query, closed])

  const picks = rows.flatMap((row) => (row.kind === 'connection' ? [row.connection] : []))

  // Start on the current connection, or on the first match while typing.
  useEffect(() => {
    const at = query.trim() ? 0 : picks.findIndex((c) => c.id === value)
    setActive(Math.max(at, 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, type, open])
  useEffect(() => {
    listRef.current?.querySelector(`[data-pick="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const choose = (connection: Connection) => {
    onChange(connection.id)
    onOpenChange(false)
  }

  const toggle = (id: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((i) => Math.min(i + 1, picks.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter' && picks[active]) {
      event.preventDefault()
      choose(picks[active])
    }
  }

  let pickIndex = -1
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(75vh,34rem)] max-w-2xl flex-col gap-3 overflow-hidden p-5">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ConnectionTypeTabs value={type} counts={counts} onChange={setType} />
          <div className="relative min-w-[12rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Name, tag, folder or host"
              aria-label="Search connections"
              className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2 text-sm outline-none placeholder:text-muted-foreground focus:border-foreground/30"
            />
          </div>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label="Connections"
          className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border bg-background/40 p-1"
        >
          {picks.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-muted-foreground">No connections match</p>
          ) : (
            rows.map((row) => {
              const indent = { paddingLeft: row.depth * 16 + 8 }
              if (row.kind === 'folder') {
                return (
                  <button
                    key={`f-${row.node.folder.id}`}
                    type="button"
                    tabIndex={-1}
                    onClick={() => toggle(row.node.folder.id)}
                    style={indent}
                    aria-expanded={row.open}
                    className="flex h-8 w-full items-center gap-1.5 rounded pr-2 text-left text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {row.open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    <FolderIcon className="h-3.5 w-3.5" />
                    <span className="truncate font-mono text-xs text-foreground">{row.node.folder.name}</span>
                    <span className="font-mono text-[11px] tabular-nums">{row.node.total}</span>
                  </button>
                )
              }
              pickIndex += 1
              const index = pickIndex
              const connection = row.connection
              const selected = connection.id === value
              const address = [row.folder, connectionAddress(connection)].filter(Boolean).join(' · ')
              return (
                <button
                  key={connection.id}
                  type="button"
                  tabIndex={-1}
                  role="option"
                  aria-selected={selected}
                  data-pick={index}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(connection)}
                  style={{ paddingLeft: row.depth * 16 + 12 }}
                  className={cn(
                    'flex h-9 w-full items-center gap-2.5 rounded pr-2 text-left transition-colors',
                    index === active ? 'bg-secondary' : 'hover:bg-secondary/60'
                  )}
                >
                  <ConnectionTypeIcon type={connectionKind(connection)} className="h-4 w-4 shrink-0" />
                  <span className="shrink-0 truncate text-sm text-foreground" style={{ maxWidth: '45%' }}>
                    {connection.name}
                  </span>
                  {(connection.tags ?? []).map((tag) => (
                    <span
                      key={tag}
                      className={cn(
                        'shrink-0 rounded-sm border px-1.5 text-[11px] leading-4',
                        getConnectionTagClass(tag)
                      )}
                    >
                      {tag}
                    </span>
                  ))}
                  <span
                    className="ml-auto min-w-0 truncate pl-2 text-right font-mono text-[11px] text-muted-foreground"
                    title={address}
                  >
                    {address}
                  </span>
                  <Check className={cn('h-3.5 w-3.5 shrink-0 text-amber-500', !selected && 'invisible')} />
                </button>
              )
            })
          )}
        </div>

        <p className="shrink-0 font-mono text-[11px] text-muted-foreground">↑ ↓ to move, Enter to pick</p>
      </DialogContent>
    </Dialog>
  )
}
