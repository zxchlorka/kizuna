import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ListPlus, ListTree, Search } from 'lucide-react'
import { JsonFieldTreeNode, fieldRowGrid } from '@/components/kafka/JsonFieldTreeNode'
import type { SchemaNode, SchemaSampleResult } from '@/lib/jsonSchemaSample'
import { cn } from '@/lib/utils'

interface JsonFieldTreeProps {
  // The merged shape of the sampled messages (buildSchemaTree).
  sample: SchemaSampleResult
  isSelected: (path: string) => boolean
  // A scalar row picked by click or Enter.
  onSelect: (node: SchemaNode) => void
  // A scalar row double-clicked.
  onConfirm?: (node: SchemaNode) => void
  // Height of the scrolling list.
  listClassName?: string
  // Classes for the outer box, e.g. to fill a flex column.
  className?: string
  // When set, object and array rows can be taken whole (see JsonFieldTreeNode).
  onSelectBranch?: (node: SchemaNode) => void
  // When set, a button hands over every field the filter shows.
  onSelectAll?: (paths: string[]) => void
}

interface VisibleEntry {
  node: SchemaNode
  depth: number
}

// pruneTree keeps nodes whose label matches the filter plus their ancestors. A
// matched node keeps its whole subtree so the user can still drill into it.
function pruneTree(node: SchemaNode, needle: string): SchemaNode | null {
  if (node.label.toLowerCase().includes(needle)) {
    return node
  }
  const children: SchemaNode[] = []
  for (const child of node.children) {
    const pruned = pruneTree(child, needle)
    if (pruned) children.push(pruned)
  }
  if (children.length === 0) return null
  return { ...node, children }
}

function collectExpandablePaths(node: SchemaNode, acc: Set<string>): void {
  for (const child of node.children) {
    if (child.expandable) acc.add(child.path)
    collectExpandablePaths(child, acc)
  }
}

function flattenVisible(node: SchemaNode, expanded: Set<string>, depth: number, out: VisibleEntry[]): void {
  for (const child of node.children) {
    out.push({ node: child, depth })
    if (child.expandable && expanded.has(child.path)) {
      flattenVisible(child, expanded, depth + 1, out)
    }
  }
}

// Every pickable field under node, in tree order.
function collectSelectable(node: SchemaNode, acc: string[]): string[] {
  for (const child of node.children) {
    if (child.selectable) acc.push(child.path)
    collectSelectable(child, acc)
  }
  return acc
}

function firstLevel(root: SchemaNode): Set<string> {
  return new Set(root.children.filter((child) => child.expandable).map((child) => child.path))
}

// The sampled JSON fields as a tree with a name filter and keyboard navigation.
// Its state starts fresh on every mount, so a dialog that mounts it while open
// opens it at the top level every time.
export function JsonFieldTree({
  sample,
  isSelected,
  onSelect,
  onConfirm,
  listClassName,
  className,
  onSelectBranch,
  onSelectAll,
}: JsonFieldTreeProps) {
  const { root, sampleCount } = sample
  const treeRef = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState('')
  const [userExpanded, setUserExpanded] = useState<Set<string>>(() => firstLevel(root))
  const [focusedPath, setFocusedPath] = useState<string | null>(() => root.children[0]?.path ?? null)

  const needle = filter.trim().toLowerCase()
  const filtering = needle !== ''

  const displayRoot = useMemo<SchemaNode>(() => {
    if (!filtering) return root
    const children = root.children
      .map((child) => pruneTree(child, needle))
      .filter((child): child is SchemaNode => child !== null)
    return { ...root, children }
  }, [root, filtering, needle])

  // While filtering, everything is force-expanded so matches are visible; the
  // user's manual expand/collapse state applies only when not filtering.
  const effectiveExpanded = useMemo(() => {
    if (!filtering) return userExpanded
    const all = new Set<string>()
    collectExpandablePaths(displayRoot, all)
    return all
  }, [filtering, userExpanded, displayRoot])

  const visible = useMemo(() => {
    const out: VisibleEntry[] = []
    flattenVisible(displayRoot, effectiveExpanded, 0, out)
    return out
  }, [displayRoot, effectiveExpanded])

  // Keep the focused row scrolled into view.
  useEffect(() => {
    if (!focusedPath || !treeRef.current || typeof CSS === 'undefined') return
    const el = treeRef.current.querySelector<HTMLElement>(`[data-path="${CSS.escape(focusedPath)}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [focusedPath])

  const toggle = (path: string) => {
    setUserExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const selectNode = (node: SchemaNode) => {
    setFocusedPath(node.path)
    onSelect(node)
  }

  const focusAt = (index: number) => {
    const entry = visible[index]
    if (entry) setFocusedPath(entry.node.path)
  }

  const handleTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (visible.length === 0) return
    const index = visible.findIndex((entry) => entry.node.path === focusedPath)
    const current = index >= 0 ? visible[index] : undefined

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        focusAt(index < 0 ? 0 : Math.min(index + 1, visible.length - 1))
        break
      case 'ArrowUp':
        event.preventDefault()
        focusAt(index <= 0 ? 0 : index - 1)
        break
      case 'ArrowRight':
        event.preventDefault()
        if (current?.node.expandable && !filtering && !effectiveExpanded.has(current.node.path)) {
          toggle(current.node.path)
        } else if (current?.node.expandable) {
          focusAt(index + 1)
        }
        break
      case 'ArrowLeft':
        event.preventDefault()
        if (current?.node.expandable && effectiveExpanded.has(current.node.path) && !filtering) {
          toggle(current.node.path)
        } else if (current) {
          // Jump to the nearest shallower ancestor row.
          for (let i = index - 1; i >= 0; i -= 1) {
            if (visible[i].depth < current.depth) {
              focusAt(i)
              break
            }
          }
        }
        break
      case 'Enter':
        event.preventDefault()
        if (!current) break
        if (current.node.expandable && !filtering) toggle(current.node.path)
        else if (current.node.selectable) selectNode(current.node)
        break
      case ' ':
        // Space takes the focused row as a column: a whole object or array where
        // the dialog allows it, a field otherwise.
        event.preventDefault()
        if (!current) break
        if (current.node.expandable && onSelectBranch && current.node.label !== '[]') onSelectBranch(current.node)
        else if (current.node.selectable) selectNode(current.node)
        break
      case 'Home':
        event.preventDefault()
        focusAt(0)
        break
      case 'End':
        event.preventDefault()
        focusAt(visible.length - 1)
        break
      default:
        break
    }
  }

  if (sampleCount === 0) {
    return (
      <div className="rounded-sm border border-dashed border-border bg-muted/10 px-4 py-8 text-center">
        <ListTree className="mx-auto h-6 w-6 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium text-foreground">No JSON messages to sample</p>
        <p className="mt-1 text-xs text-muted-foreground">Load messages in this topic, then open this again.</p>
      </div>
    )
  }

  const noMatches = filtering && visible.length === 0
  const selectable = onSelectAll ? collectSelectable(displayRoot, []) : []

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                treeRef.current?.focus()
                focusAt(0)
              }
            }}
            placeholder="Filter fields by name"
            aria-label="Filter fields by name"
            spellCheck={false}
            autoComplete="off"
            className="h-8 w-full rounded-sm border border-border bg-background pl-7 pr-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-foreground/30"
          />
          {filtering && (
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[11px] tabular-nums text-muted-foreground">
              {visible.length} {visible.length === 1 ? 'field' : 'fields'}
            </span>
          )}
        </div>
        {onSelectAll && (
          <button
            type="button"
            onClick={() => onSelectAll(selectable)}
            disabled={selectable.length === 0}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-sm border border-border px-2.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          >
            <ListPlus className="h-3.5 w-3.5" />
            {filtering ? `Add ${selectable.length} shown` : `Add all ${selectable.length}`}
          </button>
        )}
      </div>

      {/* Labels and rows share one grid and one flow item so the headings
          sit directly over the columns they name. "Seen" also carries the
          meaning of the presence column, which stays blank on every field
          present in all sampled messages. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn(fieldRowGrid, 'shrink-0 px-2 pb-1.5 font-mono text-[11px] text-muted-foreground/70')}>
          <span>Field</span>
          <span>Type</span>
          <span>Example</span>
          <span className="text-right" title="Shown only when a field is missing from some sampled messages">
            Seen
          </span>
        </div>

        <div
          ref={treeRef}
          role="tree"
          aria-label="JSON fields"
          tabIndex={0}
          onKeyDown={handleTreeKeyDown}
          onFocus={() => {
            if (!focusedPath) focusAt(0)
          }}
          className={cn(
            'overflow-y-auto overflow-x-hidden rounded-sm border border-border bg-background/40 p-1 outline-none focus-visible:ring-1 focus-visible:ring-ring',
            listClassName ?? 'max-h-[52vh] min-h-[16rem]'
          )}
        >
          {noMatches ? (
            <p className="px-2 py-6 text-center font-mono text-[11px] text-muted-foreground">
              No fields match “{filter.trim()}”.
            </p>
          ) : (
            displayRoot.children.map((child) => (
              <JsonFieldTreeNode
                key={child.path}
                node={child}
                depth={0}
                expanded={effectiveExpanded}
                focusedPath={focusedPath}
                isSelected={isSelected}
                onToggle={toggle}
                onFocus={setFocusedPath}
                onSelect={selectNode}
                onSelectBranch={onSelectBranch}
                onConfirm={(node) => {
                  setFocusedPath(node.path)
                  onConfirm?.(node)
                }}
              />
            ))
          )}
        </div>
      </div>
    </div>
  )
}
