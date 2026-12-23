import { useEffect, useRef } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { Sidebar } from '@/components/Sidebar'
import { TabBar } from '@/components/TabBar'
import { LinkOriginBar } from '@/components/links/LinkOriginBar'
import { ConnectionChips } from '@/components/ConnectionChips'
import { EmptyState } from '@/components/EmptyState'
import { ProductionBanner } from '@/components/ProductionBanner'
import { RedisKeyView } from '@/components/RedisKeyView'
import { useConnectionStore } from '@/stores/connections'
import { tabPageId, useWorkspaceStore } from '@/stores/workspace'
import { IndexInspectorView } from '@/components/IndexInspectorView'
import { PgTableView } from '@/components/PgTableView'
import { SqlConsole } from '@/components/SqlConsole/SqlConsole'
import { RedisCli } from '@/components/redis/RedisCli/RedisCli'
import { RedisOverview } from '@/components/redis/RedisOverview'
import { PostgresOverview } from '@/components/postgres/PostgresOverview'
import { KafkaTopicView } from '@/components/kafka/KafkaTopicView'
import { isRedisObjectType } from '@/lib/objectTypes'
import { isConnectionHealthStale, useConnectionHealthStore } from '@/stores/connectionHealth'
import { Button } from '@/components/ui/button'
import { decodeObjectDeepLink, encodeObjectDeepLink } from '@/lib/objectDeepLink'
import { useDataStore } from '@/stores/data'
import { findConnection } from '@/lib/databaseConnection'

export default function DataViewPage() {
  const { id } = useParams<{ id: string }>()
  const connections = useConnectionStore((state) => state.connections)
  const connectionsLoading = useConnectionStore((state) => state.loading)
  const connectionsLoadedOnce = useConnectionStore((state) => state.loadedOnce)
  const fetchConnections = useConnectionStore((state) => state.fetch)
  const hydrateHealth = useConnectionHealthStore((state) => state.hydrate)
  const healthEntry = useConnectionHealthStore((state) => (id ? state.entries[id] : undefined))
  const refreshHealth = useConnectionHealthStore((state) => state.refresh)
  const { tabs, activeTabId } = useWorkspaceStore()
  const openConnection = useWorkspaceStore((state) => state.openConnection)
  const activeTabByConnection = useWorkspaceStore((state) => state.activeTabByConnection)
  const setActiveTab = useWorkspaceStore((state) => state.setActiveTab)
  const currentConnection = findConnection(connections, id)
  const connectionTabs = tabs.filter((tab) => tabPageId(tab) === id)
  // Prefer the globally-active tab when it belongs to this connection; otherwise
  // fall back to this connection's last-active tab (or its most recent tab), so
  // switching back to a connection never shows a blank pane.
  const activeTab =
    connectionTabs.find((t) => t.id === activeTabId) ??
    connectionTabs.find((t) => t.id === (id ? activeTabByConnection[id] : undefined)) ??
    connectionTabs[connectionTabs.length - 1] ??
    null

  const [searchParams, setSearchParams] = useSearchParams()
  const openLinkedTab = useWorkspaceStore((state) => state.openLinkedTab)
  const activeFilters = useDataStore((state) =>
    activeTab ? state.tabs[activeTab.id]?.opts.filters : undefined
  )
  // The last query string this page and the URL agreed on. Anything else in the
  // address bar came from outside — first load, a pasted link, browser Back —
  // and has to be opened rather than overwritten.
  const syncedQueryRef = useRef<string | null>(null)

  useEffect(() => {
    hydrateHealth()
  }, [hydrateHealth])

  // Both directions live in one effect so their order is fixed: an address that
  // arrived from outside is always consumed before the open tab is mirrored
  // back out. Split in two, the mirror would race the arrival on first paint and
  // overwrite the incoming link with whatever tab was restored from storage.
  useEffect(() => {
    if (!id) {
      return
    }

    const incoming = searchParams.toString()
    if (incoming !== syncedQueryRef.current) {
      syncedQueryRef.current = incoming
      const link = decodeObjectDeepLink(searchParams)
      if (link) {
        openLinkedTab(id, link.object, link.objectType, link.filters)
        return
      }
    }

    const outgoing = encodeObjectDeepLink(
      activeTab && activeTab.kind === 'object'
        ? {
            object: activeTab.object,
            objectType: activeTab.objectType,
            filters: activeFilters ?? activeTab.initialFilters ?? [],
          }
        : null
    ).toString()

    if (outgoing !== incoming) {
      syncedQueryRef.current = outgoing
      setSearchParams(outgoing, { replace: true })
    }
  }, [activeFilters, activeTab, id, openLinkedTab, searchParams, setSearchParams])

  // Keep the global activeTabId in sync with the resolved tab so TabBar (which
  // reads activeTabId) highlights the correct tab after a connection switch.
  useEffect(() => {
    // The effect above may have opened a tab from the address in this same pass.
    // Then activeTab is from before that, and writing it back would hide the tab.
    if (useWorkspaceStore.getState().activeTabId !== activeTabId) {
      return
    }
    if (activeTab && activeTab.id !== activeTabId) {
      setActiveTab(activeTab.id)
    }
  }, [activeTab, activeTabId, setActiveTab])

  useEffect(() => {
    if (id) {
      openConnection(id)
    }
  }, [id, openConnection])

  useEffect(() => {
    if (connections.length === 0 && !connectionsLoading && !connectionsLoadedOnce) {
      void fetchConnections()
    }
  }, [connections.length, connectionsLoadedOnce, connectionsLoading, fetchConnections])

  useEffect(() => {
    if (!id || !currentConnection) {
      return
    }
    if (!isConnectionHealthStale(healthEntry) && !healthEntry?.checking) {
      return
    }
    void refreshHealth(id).catch(() => {
      // Connection page renders the health failure as one status banner.
    })
  }, [currentConnection, healthEntry, id, refreshHealth])

  if (!id) return null

  const healthStatus = healthEntry?.status ?? 'unknown'
  const healthChecking = healthEntry?.checking ?? false
  const showHealthBanner = Boolean(
    currentConnection &&
      (healthChecking || healthStatus === 'unhealthy' || healthStatus === 'unknown')
  )

  return (
    <div className="flex h-screen flex-col bg-background">
      <ConnectionChips activeId={id} />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar connId={id} />

        <div className="flex flex-1 flex-col overflow-hidden">
          <ProductionBanner visible={Boolean(currentConnection?.tags?.includes('production'))} />
          {showHealthBanner && (
            <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/20 px-4 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                {healthChecking ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                )}
                <span className="min-w-0 truncate font-mono text-muted-foreground">
                  {healthChecking
                    ? 'Checking connection…'
                    : healthStatus === 'unhealthy'
                      ? healthEntry?.error ?? 'Connection is offline.'
                      : 'Connection health has not been checked yet.'}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 shrink-0 gap-1.5 text-xs"
                disabled={healthChecking}
                onClick={() => void refreshHealth(id, { force: true }).catch(() => undefined)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </Button>
            </div>
          )}
          <TabBar connId={id} />
          {activeTab?.kind === 'object' && activeTab.origin && <LinkOriginBar origin={activeTab.origin} />}

          <div className="flex flex-1 overflow-hidden">
            {activeTab ? (
              activeTab.kind === 'sql' ? (
                <SqlConsole tabId={activeTab.id} connId={activeTab.connId} />
              ) : activeTab.kind === 'redis-cli' ? (
                <RedisCli tabId={activeTab.id} connId={activeTab.connId} />
              ) : activeTab.kind === 'overview' ? (
                currentConnection?.type === 'postgres' ? (
                  <PostgresOverview connId={activeTab.connId} />
                ) : (
                  <RedisOverview connId={activeTab.connId} />
                )
              ) : activeTab.objectType === 'index' ? (
                <IndexInspectorView
                  connId={activeTab.connId}
                  object={activeTab.object}
                  tabId={activeTab.id}
                />
              ) : activeTab.objectType === 'kafka_topic' ? (
                // Keyed by tab: two topic tabs side by side would otherwise
                // share one instance and its unapplied filter draft.
                <KafkaTopicView
                  key={activeTab.id}
                  tabId={activeTab.id}
                  connId={activeTab.connId}
                  topic={activeTab.object}
                />
              ) : isRedisObjectType(activeTab.objectType) || activeTab.objectType === 'namespace' ? (
                <RedisKeyView
                  connId={activeTab.connId}
                  tabId={activeTab.id}
                  object={activeTab.object}
                  objectType={activeTab.objectType}
                  ttlSeconds={activeTab.ttlSeconds ?? null}
                />
              ) : (
                <PgTableView
                  connId={activeTab.connId}
                  object={activeTab.object}
                  tabId={activeTab.id}
                />
              )
            ) : (
              <div className="flex flex-1 items-center justify-center p-6">
                <div className="w-full max-w-md">
                  <EmptyState
                    variant="no_tables"
                    title={
                      currentConnection?.type === 'redis'
                        ? 'Select a Redis key'
                        : currentConnection?.type === 'kafka'
                          ? 'Select a Kafka topic'
                          : 'Select a table'
                    }
                    description={
                      currentConnection?.type === 'redis'
                        ? 'Choose a typed Redis key from the namespace tree. Value editing will follow in the next slice.'
                        : currentConnection?.type === 'kafka'
                          ? 'Choose a topic from the list to browse messages, partitions, and consumer groups.'
                          : 'Choose a table from the object tree to inspect rows, run DDL actions, and edit data.'
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
