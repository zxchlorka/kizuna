import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useInvestigate } from '@/hooks/useInvestigate'
import { findConnection, parentConnectionId } from '@/lib/databaseConnection'
import { linkedPlaces, mainPlace, placeKey, placeText, type LinkPlace } from '@/lib/investigate'
import { buildPaletteEntries, mergeNamespaces, redisSeparator, searchPalette, topNamespaces, type PaletteEntry } from '@/lib/commandPalette'
import { cn } from '@/lib/utils'
import { PALETTE_SHORTCUT, useCommandPaletteStore } from '@/stores/commandPalette'
import { useConnectionStore } from '@/stores/connections'
import { useLinksStore } from '@/stores/links'
import { useFoldersStore } from '@/stores/folders'
import { useWorkspaceStore } from '@/stores/workspace'

const TYPE_LABEL: Record<string, string> = { table: 'table', view: 'view', kafka_topic: 'topic', namespace: 'namespace' }

const NAMESPACES_KEY = 'kizuna:palette:redisNamespaces'

function readNamespaces(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(NAMESPACES_KEY)
    return raw ? (JSON.parse(raw) as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

// ⌘K / Ctrl+K from anywhere: jump to a connection, to a table, view or topic
// whose tree has already been opened, or to a Redis namespace seen in any
// earlier visit.
export function CommandPalette() {
  const navigate = useNavigate()
  const connections = useConnectionStore((state) => state.connections)
  const folders = useFoldersStore((state) => state.folders)
  const foldersLoaded = useFoldersStore((state) => state.loaded)
  const fetchFolders = useFoldersStore((state) => state.fetch)
  const treeItems = useWorkspaceStore((state) => state.treeItems)
  const openTab = useWorkspaceStore((state) => state.openTab)
  const setKeyPattern = useWorkspaceStore((state) => state.setKeyPattern)
  const open = useCommandPaletteStore((state) => state.open)
  const setOpen = useCommandPaletteStore((state) => state.setOpen)
  const toggle = useCommandPaletteStore((state) => state.toggle)
  const [namespaces, setNamespaces] = useState(readNamespaces)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const links = useLinksStore((state) => state.links)
  const linksLoaded = useLinksStore((state) => state.loaded)
  const fetchLinks = useLinksStore((state) => state.fetch)
  const investigate = useInvestigate()
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // event.code is the physical key: with a Russian layout event.key is 'л'.
      if ((event.metaKey || event.ctrlKey) && (event.code === 'KeyK' || event.key.toLowerCase() === 'k')) {
        event.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggle])

  // Remember every Redis namespace a tree has shown, so the next visit can jump
  // to it without opening the connection first.
  useEffect(() => {
    let changed = false
    const next = { ...namespaces }
    for (const conn of connections) {
      if (conn.type !== 'redis') continue
      const seen = topNamespaces(treeItems[`${conn.id}::`] ?? [], redisSeparator(conn))
      if (seen.length === 0) continue
      const merged = mergeNamespaces(next[conn.id], seen)
      if (merged.length !== (next[conn.id]?.length ?? 0)) {
        next[conn.id] = merged
        changed = true
      }
    }
    if (!changed) return
    setNamespaces(next)
    try {
      localStorage.setItem(NAMESPACES_KEY, JSON.stringify(next))
    } catch {
      // Blocked storage: remembered for this visit only.
    }
  }, [connections, treeItems, namespaces])

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  // The palette opens on any page, not only the list that loads folders. A
  // failure only costs the folder paths, so it stays silent.
  useEffect(() => {
    if (open && !foldersLoaded) void fetchFolders().catch(() => undefined)
  }, [open, foldersLoaded, fetchFolders])
  useEffect(() => {
    if (open && !linksLoaded) void fetchLinks().catch(() => undefined)
  }, [open, linksLoaded, fetchLinks])

  const entries = useMemo(() => (open ? buildPaletteEntries(connections, treeItems, namespaces, folders) : []), [open, connections, treeItems, namespaces, folders])
  const results = useMemo(() => searchPalette(entries, query), [entries, query])
  // An id says nothing about whose it is, so every kind of id the links know is
  // offered. Only for a query with a digit: names of tables have few.
  const id = query.trim()
  const ids = useMemo(
    () =>
      open && /^\S*\d\S*$/.test(id)
        ? linkedPlaces(links)
            .map((group) => group.filter((place) => findConnection(connections, place.connId)))
            .filter((group) => group.length > 1)
            .map((group) => mainPlace(links, group))
        : [],
    [open, id, links, connections]
  )
  const total = results.length + ids.length
  const typeById = useMemo(() => new Map(connections.map((c) => [c.id, connectionKind(c)])), [connections])

  useEffect(() => setActive(0), [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const choose = (entry: PaletteEntry) => {
    setOpen(false)
    navigate(`/connections/${entry.connId}`)
    if (entry.objectType === 'namespace' && entry.object) void setKeyPattern(entry.connId, entry.object)
    else if (entry.object && entry.objectType) openTab(entry.connId, entry.object, entry.objectType)
  }

  const chooseId = (place: LinkPlace) => {
    setOpen(false)
    investigate(place, id)
  }

  const onInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((i) => Math.min(i + 1, total - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter' && active < total) {
      event.preventDefault()
      if (results[active]) choose(results[active])
      else chooseId(ids[active - results.length])
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-[18%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 data-[state=open]:slide-in-from-top-[16%]">
        <DialogTitle className="sr-only">Go to</DialogTitle>
        <DialogDescription className="sr-only">Search connections, the tables, views and topics already loaded in their trees, and Redis namespaces browsed before.</DialogDescription>
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Go to connection, table, topic or namespace, or paste an id"
            aria-label="Go to connection, table or topic"
            role="combobox"
            aria-expanded
            aria-controls="command-palette-list"
            aria-activedescendant={active < total ? `palette-${active}` : undefined}
            spellCheck={false}
            autoComplete="off"
            className="h-12 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-muted-foreground/60"
          />
          <kbd className="rounded-sm border border-border px-1.5 font-mono text-[11px] text-muted-foreground">esc</kbd>
        </div>

        <div ref={listRef} id="command-palette-list" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
          {total === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">
              Nothing matches what has been opened so far.
            </p>
          ) : (
            results.map((entry, index) => {
              const type = typeById.get(parentConnectionId(entry.connId))
              return (
                <button
                  key={entry.id}
                  id={`palette-${index}`}
                  data-index={index}
                  type="button"
                  role="option"
                  aria-selected={index === active}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(entry)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-sm px-2.5 py-2 text-left',
                    index === active ? 'bg-amber-500/10' : 'hover:bg-muted/40'
                  )}
                >
                  {type && <ConnectionTypeIcon type={type} className="h-4 w-4 shrink-0" />}
                  {entry.object ? (
                    <>
                      <span className="min-w-0 flex-1 truncate font-mono text-sm">{entry.object}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        {TYPE_LABEL[entry.objectType ?? ''] ?? entry.objectType} · {entry.connName}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate text-sm">{entry.connName}</span>
                      {entry.folderPath && (
                        <span className="max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted-foreground">
                          {entry.folderPath}
                        </span>
                      )}
                    </>
                  )}
                </button>
              )
            })
          )}
          {ids.length > 0 && (
            <div className={cn('px-2.5 pb-1 text-[11px] text-muted-foreground', results.length > 0 && 'pt-3')}>
              Investigate <span className="font-mono text-foreground">{id}</span> as
            </div>
          )}
          {ids.map((place, offset) => {
            const index = results.length + offset
            const type = typeById.get(parentConnectionId(place.connId))
            return (
              <button
                key={placeKey(place)}
                id={`palette-${index}`}
                data-index={index}
                type="button"
                role="option"
                aria-selected={index === active}
                onMouseMove={() => setActive(index)}
                onClick={() => chooseId(place)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-sm px-2.5 py-2 text-left',
                  index === active ? 'bg-amber-500/10' : 'hover:bg-muted/40'
                )}
              >
                <ConnectionTypeIcon type={type ?? place.kind} className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate font-mono text-sm">{placeText(place)}</span>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {findConnection(connections, place.connId)?.name}
                </span>
              </button>
            )
          })}
        </div>

        <footer className="flex items-end justify-between gap-6 border-t border-border/70 bg-muted/10 px-4 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
          <p className="max-w-sm">
            Tables, views and topics appear once you have opened their connection. Redis namespaces you have browsed are
            remembered; keys themselves are never scanned from here.
          </p>
          <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-muted-foreground/70">
            <span>↑↓ move</span>
            <span>↵ open</span>
            <span>{PALETTE_SHORTCUT} toggle</span>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
