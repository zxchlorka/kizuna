import { useState } from 'react'
import { Search } from 'lucide-react'
import { NodeIcon } from '@/components/map/NodeIcon'
import { NodeName } from '@/components/map/NodeName'
import { findConnection } from '@/lib/databaseConnection'
import { searchLinkMap, type LinkMap } from '@/lib/linkMap'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'

const SHOWN = 12

/** Finds an object of the map by a part of its name and puts it in the centre. */
export function MapSearch({ map, onPick }: { map: LinkMap; onPick: (id: string) => void }) {
  const connections = useConnectionStore((state) => state.connections)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [open, setOpen] = useState(false)
  const found = searchLinkMap(map, query)
  const shown = found.slice(0, SHOWN)

  const pick = (id: string) => {
    setQuery('')
    setOpen(false)
    onPick(id)
  }

  return (
    <div className="relative w-64">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false)
          if (event.key === 'Enter' && shown[active]) pick(shown[active].id)
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
          if (step !== 0 && shown.length > 0) {
            event.preventDefault()
            setActive((active + step + shown.length) % shown.length)
          }
        }}
        role="combobox"
        aria-expanded={open && query.trim() !== ''}
        aria-controls="map-search-results"
        aria-label="Find a table, topic or key"
        placeholder="Find a table, topic or key"
        spellCheck={false}
        autoComplete="off"
        className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2 text-xs outline-none placeholder:text-muted-foreground focus:border-foreground/30"
      />
      {open && query.trim() !== '' && (
        <div
          id="map-search-results"
          role="listbox"
          className="absolute right-0 top-10 z-50 w-96 rounded-md border border-border bg-popover p-1 shadow-md"
        >
          {shown.map((node, index) => (
            <div
              key={node.id}
              role="option"
              aria-selected={index === active}
              // Before the input loses focus, which closes the list.
              onMouseDown={(event) => {
                event.preventDefault()
                pick(node.id)
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5',
                index === active && 'bg-secondary'
              )}
            >
              <NodeIcon connId={node.connId} />
              <NodeName node={node} className="flex-1" />
              <span className="max-w-32 shrink-0 truncate text-[11px] text-muted-foreground">
                {findConnection(connections, node.connId)?.name}
              </span>
            </div>
          ))}
          {found.length > SHOWN && (
            <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
              {found.length - SHOWN} more, type a longer part
            </p>
          )}
          {found.length === 0 && (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">No linked object has this in its name.</p>
          )}
        </div>
      )}
    </div>
  )
}
