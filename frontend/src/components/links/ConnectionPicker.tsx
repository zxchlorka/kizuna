import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { folderPath } from '@/lib/connectionFolders'
import { connectionAddress, searchConnections } from '@/lib/connectionSearch'
import { getConnectionTagClass } from '@/lib/connectionTags'
import { cn } from '@/lib/utils'
import { useFoldersStore } from '@/stores/folders'
import type { Connection } from '@/types/api'

interface ConnectionPickerProps {
  connections: Connection[]
  value: string
  onChange: (id: string) => void
}

// A searchable list instead of a plain select: with dozens of connections, and
// the same name in several folders, the folder, tags and address are what tell
// them apart, and typing "stage redis" beats scrolling.
export function ConnectionPicker({ connections, value, onChange }: ConnectionPickerProps) {
  const folders = useFoldersStore((state) => state.folders)
  const foldersLoaded = useFoldersStore((state) => state.loaded)
  const fetchFolders = useFoldersStore((state) => state.fetch)
  const [editing, setEditing] = useState(!value)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)
  const justChose = useRef(false)

  const pathOf = useMemo(() => {
    const paths = new Map(connections.map((c) => [c.id, folderPath(folders, c.folder_id).join(' / ')]))
    return (connection: Connection) => paths.get(connection.id) ?? ''
  }, [connections, folders])

  const results = useMemo(() => searchConnections(connections, query, pathOf), [connections, query, pathOf])
  const selected = connections.find((c) => c.id === value)

  // Opened straight from a data page the list page never loaded the folders;
  // without them the path that tells duplicate names apart is missing.
  useEffect(() => {
    if (!foldersLoaded) void fetchFolders().catch(() => undefined)
  }, [foldersLoaded, fetchFolders])
  // The dialog sets the value after it opens (edit mode), so follow it.
  useEffect(() => setEditing(!value), [value])
  useEffect(() => setActive(0), [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  // Keep keyboard focus on the field after a pick; otherwise it falls back to the
  // dialog itself when the list unmounts.
  useEffect(() => {
    if (!editing && justChose.current) {
      justChose.current = false
      selectedRef.current?.focus()
    }
  }, [editing])

  const choose = (connection: Connection) => {
    justChose.current = true
    onChange(connection.id)
    setQuery('')
    setEditing(false)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((i) => Math.min(i + 1, results.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter' && results[active]) {
      event.preventDefault()
      choose(results[active])
    }
  }

  if (selected && !editing) {
    return (
      <button
        ref={selectedRef}
        type="button"
        onClick={() => setEditing(true)}
        className="flex h-10 w-full items-center gap-2.5 rounded-md border border-input bg-background px-3 text-left transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ConnectionRow connection={selected} folder={pathOf(selected)} />
        <span className="shrink-0 text-xs text-muted-foreground">Change</span>
      </button>
    )
  }

  return (
    <div className="overflow-hidden rounded-md border border-input bg-background">
      <div className="relative border-b border-border">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          autoFocus={Boolean(value)}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search by name, tag, folder or host"
          aria-label="Search connections"
          className="h-9 w-full bg-transparent pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div ref={listRef} role="listbox" aria-label="Connections" className="max-h-64 overflow-y-auto p-1">
        {results.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">No connections match</p>
        ) : (
          results.map((connection, index) => (
            <button
              key={connection.id}
              type="button"
              role="option"
              aria-selected={connection.id === value}
              data-index={index}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(connection)}
              className={cn(
                'flex h-9 w-full items-center gap-2.5 rounded px-2 text-left transition-colors',
                index === active ? 'bg-secondary' : 'hover:bg-secondary'
              )}
            >
              <ConnectionRow connection={connection} folder={pathOf(connection)} />
            </button>
          ))
        )}
      </div>
    </div>
  )
}

function ConnectionRow({ connection, folder }: { connection: Connection; folder: string }) {
  const tags = connection.tags ?? []
  return (
    <>
      <ConnectionTypeIcon type={connectionKind(connection)} className="h-4 w-4 shrink-0" />
      <span className="truncate text-sm text-foreground">{connection.name}</span>
      {tags.map((tag) => (
        <span key={tag} className={cn('shrink-0 rounded-sm border px-1.5 text-[11px] leading-4', getConnectionTagClass(tag))}>
          {tag}
        </span>
      ))}
      <span className="ml-auto min-w-0 truncate pl-2 text-right font-mono text-[11px] text-muted-foreground">
        {[folder, connectionAddress(connection)].filter(Boolean).join(' · ')}
      </span>
    </>
  )
}
