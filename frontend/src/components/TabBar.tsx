import { useState } from 'react'
import { Activity, Braces, CircleDot, Database, Eye, Folder, Gauge, Hash, List, ListOrdered, Plus, SquareTerminal, Table2, TerminalSquare, X, Zap } from 'lucide-react'
import { MapButton } from '@/components/map/MapButton'
import { Button } from '@/components/ui/button'
import { FloatingMenu, FloatingMenuItem, FloatingMenuLabel, FloatingMenuSeparator } from '@/components/ui/floating-menu'
import { confirmCloseConsoles } from '@/lib/sqlSessions'
import { cn } from '@/lib/utils'
import { ConnectionLinksButton } from '@/components/links/ConnectionLinksButton'
import { useConnectionStore } from '@/stores/connections'
import { tabPageId, useWorkspaceStore } from '@/stores/workspace'
import { isRedisObjectType } from '@/lib/objectTypes'
import type { ObjectType } from '@/types/api'
import { findConnection } from '@/lib/databaseConnection'

interface TabBarProps {
  connId: string
}

function tabIcon(kind: 'sql' | 'redis-cli' | 'overview' | ObjectType) {
  if (kind === 'overview') {
    return <Gauge className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
  }
  if (kind === 'sql') {
    return <SquareTerminal className="h-3.5 w-3.5 text-muted-foreground" />
  }
  if (kind === 'redis-cli') {
    return <TerminalSquare className="h-3.5 w-3.5 text-cyan-500" />
  }
  if (kind === 'namespace') {
    return <Folder className="h-3.5 w-3.5 text-muted-foreground" />
  }
  if (isRedisObjectType(kind)) {
    switch (kind) {
      case 'redis_string':
        return <Database className="h-3.5 w-3.5 text-red-500" />
      case 'redis_hash':
        return <Hash className="h-3.5 w-3.5 text-emerald-500" />
      case 'redis_list':
        return <List className="h-3.5 w-3.5 text-sky-500" />
      case 'redis_set':
        return <CircleDot className="h-3.5 w-3.5 text-violet-500" />
      case 'redis_zset':
        return <ListOrdered className="h-3.5 w-3.5 text-pink-500" />
      case 'redis_stream':
        return <Activity className="h-3.5 w-3.5 text-muted-foreground" />
      case 'redis_json':
        return <Braces className="h-3.5 w-3.5 text-cyan-500" />
      default:
        return <Database className="h-3.5 w-3.5 text-muted-foreground" />
    }
  }
  if (kind === 'view') {
    return <Eye className="h-3.5 w-3.5 text-purple-500" />
  }
  if (kind === 'index') {
    return <Zap className="h-3.5 w-3.5 text-yellow-500" />
  }
  return <Table2 className="h-3.5 w-3.5 text-blue-500" />
}

export function TabBar({ connId }: TabBarProps) {
  const {
    tabs,
    activeTabId,
    setActiveTab,
    closeTab,
    closeTabsExcept,
    closeAllTabs,
    openSqlTab,
    openRedisCliTab,
    openOverviewTab,
  } = useWorkspaceStore()
  // Where the bulk-close menu is anchored, or null when it is shut.
  const [menuTab, setMenuTab] = useState<{ id: string; x: number; y: number } | null>(null)
  const connection = useConnectionStore((state) => findConnection(state.connections, connId))
  const isRedis = connection?.type === 'redis'
  const isKafka = connection?.type === 'kafka'
  const visibleTabs = tabs.filter((tab) => tabPageId(tab) === connId)
  // Every close goes through here so a console with an open transaction asks first.
  const closeIf = (tabIds: string[], close: () => void) => {
    if (confirmCloseConsoles(tabIds)) close()
  }
  const idsAfter = (tabId: string) => visibleTabs.slice(visibleTabs.findIndex((tab) => tab.id === tabId) + 1).map((tab) => tab.id)

  return (
    <div className="flex min-h-[42px] items-center justify-between gap-2 border-b border-border bg-muted/30 pr-2">
      <div className="flex min-h-[42px] flex-1 items-center gap-0 overflow-x-auto">
        {visibleTabs.map((tab) => (
          <div
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            // Right-click is where every editor keeps these, and a session on
            // one connection piles up tabs far faster than the little X clears
            // them.
            onContextMenu={(event) => {
              event.preventDefault()
              setMenuTab({ id: tab.id, x: event.clientX, y: event.clientY })
            }}
            // Middle click closes, as in a browser. Swallowing the mousedown
            // keeps the browser from starting autoscroll first.
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault()
            }}
            onAuxClick={(event) => {
              if (event.button === 1) closeIf([tab.id], () => closeTab(tab.id))
            }}
            className={cn(
              'group flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-border px-3 py-2 text-sm',
              tab.id === activeTabId
                ? 'border-b-2 border-b-primary bg-background text-foreground'
                : 'text-muted-foreground hover:bg-background/50 hover:text-foreground'
            )}
          >
            {tabIcon(
              tab.kind === 'sql'
                ? 'sql'
                : tab.kind === 'redis-cli'
                  ? 'redis-cli'
                  : tab.kind === 'overview'
                    ? 'overview'
                    : tab.objectType
            )}
            <span className="max-w-[140px] truncate">{tab.label}</span>
            <button
              onClick={(e) => {
                e.stopPropagation()
                closeIf([tab.id], () => closeTab(tab.id))
              }}
              className="ml-1 rounded p-0.5 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-muted"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>
      {menuTab && (
        <FloatingMenu x={menuTab.x} y={menuTab.y} onClose={() => setMenuTab(null)}>
          <FloatingMenuLabel>
            {tabs.find((tab) => tab.id === menuTab.id)?.label ?? 'Tab'}
          </FloatingMenuLabel>
          <FloatingMenuItem onClick={() => { closeIf([menuTab.id], () => closeTab(menuTab.id)); setMenuTab(null) }}>Close</FloatingMenuItem>
          <FloatingMenuItem
            disabled={visibleTabs.length < 2}
            onClick={() => {
              closeIf(visibleTabs.filter((tab) => tab.id !== menuTab.id).map((tab) => tab.id), () => closeTabsExcept(menuTab.id, 'others'))
              setMenuTab(null)
            }}
          >
            Close others
          </FloatingMenuItem>
          <FloatingMenuItem
            disabled={visibleTabs.findIndex((tab) => tab.id === menuTab.id) >= visibleTabs.length - 1}
            onClick={() => {
              closeIf(idsAfter(menuTab.id), () => closeTabsExcept(menuTab.id, 'right'))
              setMenuTab(null)
            }}
          >
            Close to the right
          </FloatingMenuItem>
          <FloatingMenuSeparator />
          <FloatingMenuItem onClick={() => { closeIf(tabs.map((tab) => tab.id), closeAllTabs); setMenuTab(null) }}>
            Close all
          </FloatingMenuItem>
        </FloatingMenu>
      )}

      {isKafka ? (
        <MapButton connId={connId} className="text-xs" title="Show what the topics of this connection are linked with" />
      ) : isRedis ? (
        <>
          {/* Which server this is, and how it is wired, belong to the
              connection — not to every key opened on it. */}
          <span
            className="hidden shrink-0 truncate font-mono text-[11px] text-muted-foreground md:inline"
            title="The connection these tabs read from"
          >
            {connection?.name}
            <span className="opacity-50"> · {connection?.mode ?? 'standalone'}</span>
          </span>
          <ConnectionLinksButton connId={connId} />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1.5 text-xs"
            onClick={() => openOverviewTab(connId)}
            title="Show memory, limits and key count for this server"
          >
            <Gauge className="h-3.5 w-3.5" />
            Overview
          </Button>
          <MapButton connId={connId} className="text-xs" title="Show what the keys of this connection are linked with" />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1.5 text-xs"
            onClick={() => openRedisCliTab(connId)}
            title="Open a new Redis CLI tab"
          >
            <Plus className="h-3.5 w-3.5" />
            New CLI
          </Button>
        </>
      ) : (
        <>
          <ConnectionLinksButton connId={connId} />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1.5 text-xs"
            onClick={() => openOverviewTab(connId)}
            title="Show what this server is doing: activity, blocking, top queries, tables"
          >
            <Gauge className="h-3.5 w-3.5" />
            Overview
          </Button>
          <MapButton connId={connId} className="text-xs" title="Show the tables of this database and how they are linked" />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 shrink-0 gap-1.5 text-xs"
          onClick={() => openSqlTab(connId)}
          title="Open a new SQL console tab"
        >
            <Plus className="h-3.5 w-3.5" />
            New SQL
          </Button>
        </>
      )}
    </div>
  )
}
