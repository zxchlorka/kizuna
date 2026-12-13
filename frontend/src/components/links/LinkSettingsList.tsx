import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Pencil, Search, Trash2 } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { connectionKind } from '@/lib/connectionKind'
import { groupLinksByConnection, type LinkDirection } from '@/lib/linkGroups'
import { linkSummary } from '@/lib/links'
import type { Connection, LinkRecord } from '@/types/api'

interface LinkSettingsListProps {
  links: LinkRecord[]
  connections: Connection[]
  connectionName: (connId: string) => string
  onEdit: (link: LinkRecord) => void
  onDelete: (link: LinkRecord) => void
}

const DIRECTION: Record<LinkDirection, { glyph: string; title: string }> = {
  out: { glyph: '→', title: 'Starts here' },
  in: { glyph: '←', title: 'Points here' },
  self: { glyph: '↔', title: 'Both ends on this connection' },
}

/**
 * Links grouped by connection, each group folded until opened. A long flat
 * list made one link hard to find; here the reader opens the connection they
 * are thinking of, or types part of a topic, key or table to open every group
 * that has it.
 */
export function LinkSettingsList({ links, connections, connectionName, onEdit, onDelete }: LinkSettingsListProps) {
  const [query, setQuery] = useState('')
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())

  const needle = query.trim().toLowerCase()
  const groups = useMemo(() => {
    const all = groupLinksByConnection(links, connections)
    if (!needle) return all
    return all
      .map((group) => ({
        ...group,
        databases: group.databases
          .map((database) => ({
            ...database,
            items: database.items.filter((item) => linkSummary(item.link, connectionName).toLowerCase().includes(needle)),
          }))
          .filter((database) => database.items.length > 0),
      }))
      .filter((group) => group.databases.length > 0)
  }, [links, connections, connectionName, needle])

  const toggle = (key: string) =>
    setOpenGroups((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a link by topic, key, table or field"
          className="h-8 w-full rounded-sm border border-border bg-background pl-7 pr-2 text-xs outline-none focus:border-foreground/30"
        />
      </div>
      {groups.length === 0 && <p className="text-xs text-muted-foreground">No links match.</p>}
      <div className="divide-y divide-border/60 rounded-sm border border-border">
        {groups.map((group) => {
          const key = group.connId ?? 'orphaned'
          // A search opens every group that has a match; otherwise the reader decides.
          const isOpen = needle !== '' || openGroups.has(key)
          const connection = connections.find((candidate) => candidate.id === group.connId)
          return (
            <div key={key}>
              <button
                type="button"
                onClick={() => toggle(key)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/30"
              >
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                {connection && <ConnectionTypeIcon type={connectionKind(connection)} className="h-3.5 w-3.5 shrink-0" />}
                <span className="min-w-0 truncate">{group.name}</span>
                <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{group.count}</span>
              </button>
              {isOpen && (
                <div className="space-y-2 px-3 pb-3">
                  {group.databases.map((database) => (
                    <div key={database.connId} className="space-y-1">
                      {group.databases.length > 1 && (
                        <div className="pl-5 font-mono text-[11px] text-muted-foreground">{database.label}</div>
                      )}
                      {database.items.map(({ link, direction }) => (
                        <div
                          key={`${link.id}-${direction}`}
                          className="ml-5 flex items-center justify-between gap-3 rounded-sm border border-border bg-background px-3 py-1.5"
                        >
                          <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
                            <span className="shrink-0 text-muted-foreground" title={DIRECTION[direction].title}>
                              {DIRECTION[direction].glyph}
                            </span>
                            <span className="truncate text-foreground" title={linkSummary(link, connectionName)}>
                              {linkSummary(link, connectionName)}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              className="text-muted-foreground hover:text-foreground"
                              onClick={() => onEdit(link)}
                              aria-label="Edit link"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              className="text-muted-foreground hover:text-destructive"
                              onClick={() => onDelete(link)}
                              aria-label="Delete link"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
