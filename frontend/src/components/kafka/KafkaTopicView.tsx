import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, FileCode2, Layers, Lock, MessagesSquare, RefreshCw, Send, SlidersHorizontal, Users } from 'lucide-react'
import { KafkaConsumerGroups } from '@/components/kafka/KafkaConsumerGroups'
import { KafkaResetOffsetsDialog } from '@/components/kafka/KafkaResetOffsetsDialog'
import { KafkaTopicConfig } from '@/components/kafka/KafkaTopicConfig'
import { KafkaMessageBrowser } from '@/components/kafka/KafkaMessageBrowser'
import { KafkaPartitionsTable } from '@/components/kafka/KafkaPartitionsTable'
import { KafkaExportDialog } from '@/components/kafka/KafkaExportDialog'
import { KafkaProduceModal } from '@/components/kafka/KafkaProduceModal'
import { rfc3339ToLocalInput } from '@/components/kafka/KafkaSeekControl'
import { KafkaProtoDialog } from '@/components/kafka/KafkaProtoDialog'
import { CreateLinkDialog } from '@/components/links/CreateLinkDialog'
import { ErrorBanner } from '@/components/ErrorBanner'
import { LoadingSkeleton } from '@/components/LoadingSkeleton'
import { Button } from '@/components/ui/button'
import { useOpenLinkSource, useOpenLinkTarget } from '@/hooks/useOpenLink'
import { canReverse, connectionLinks, linkTouchesObject } from '@/lib/links'
import { cn } from '@/lib/utils'
import { useConnectionStore } from '@/stores/connections'
import { kafkaFieldExportUrl, topicColumnsKey, useKafkaStore } from '@/stores/kafka'
import { useLinksStore } from '@/stores/links'
import { newExportId, useExportsStore } from '@/stores/exports'
import { fetchTopicProto, shortMessageName, type TopicProto } from '@/stores/kafkaProto'
import type { KafkaMessageRow } from '@/stores/kafka'
import type { LinkRecord, ObjectItem } from '@/types/api'
import { findConnection } from '@/lib/databaseConnection'

interface KafkaTopicViewProps {
  tabId: string
  connId: string
  topic: string
}

type TopicTab = 'messages' | 'partitions' | 'groups' | 'config'

// A stable reference: a fresh [] per render would look like new state to the
// store subscription and repaint the table for nothing.
const EMPTY_COLUMNS: string[] = []

const tabs: Array<{ id: TopicTab; label: string; icon: typeof MessagesSquare }> = [
  { id: 'messages', label: 'Messages', icon: MessagesSquare },
  { id: 'partitions', label: 'Partitions', icon: Layers },
  { id: 'groups', label: 'Consumer Groups', icon: Users },
  { id: 'config', label: 'Config', icon: SlidersHorizontal },
]

export function KafkaTopicView({ tabId, connId, topic }: KafkaTopicViewProps) {
  const [activeTab, setActiveTab] = useState<TopicTab>('messages')
  const [produceOpen, setProduceOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [proto, setProto] = useState<TopicProto | null>(null)
  const [protoOpen, setProtoOpen] = useState(false)
  const readOnly = useConnectionStore(
    (state) => findConnection(state.connections, connId)?.read_only ?? false
  )
  const production = useConnectionStore(
    (state) => findConnection(state.connections, connId)?.tags?.includes('production') ?? false
  )
  const [resetGroup, setResetGroup] = useState<ObjectItem | null>(null)
  const tab = useKafkaStore((state) => state.tabs[tabId])
  const columns = useKafkaStore((state) => state.columnsByTopic[topicColumnsKey(connId, topic)] ?? EMPTY_COLUMNS)
  const addColumn = useKafkaStore((state) => state.addColumn)
  const removeColumn = useKafkaStore((state) => state.removeColumn)
  const trackExport = useExportsStore((state) => state.track)
  const fetchTopicChildren = useKafkaStore((state) => state.fetchTopicChildren)
  const loadInitialMessages = useKafkaStore((state) => state.loadInitialMessages)
  const refreshMessages = useKafkaStore((state) => state.refreshMessages)
  const fetchOlderMessages = useKafkaStore((state) => state.fetchOlderMessages)
  const setPartitionFilter = useKafkaStore((state) => state.setPartitionFilter)
  const setSeek = useKafkaStore((state) => state.setSeek)
  const setDirection = useKafkaStore((state) => state.setDirection)
  const setLoadedFilter = useKafkaStore((state) => state.setLoadedFilter)
  const clearLoadedFilter = useKafkaStore((state) => state.clearLoadedFilter)
  const searchTopic = useKafkaStore((state) => state.searchTopic)
  const scanMore = useKafkaStore((state) => state.scanMore)
  const cancelScan = useKafkaStore((state) => state.cancelScan)
  const scanAll = useKafkaStore((state) => state.scanAll)
  const cancelScanAll = useKafkaStore((state) => state.cancelScanAll)
  const clearSearch = useKafkaStore((state) => state.clearSearch)
  const fetchLinks = useLinksStore((state) => state.fetch)
  const links = useLinksStore((state) => state.links)
  const connections = useConnectionStore((state) => state.connections)
  // Both ends of a link are named: the far end is usually a different
  // connection, and the summary is otherwise ambiguous between servers.
  const connectionName = useCallback(
    (id: string) => findConnection(connections, id)?.name ?? id,
    [connections]
  )
  const openLinkTarget = useOpenLinkTarget()
  const openLinkSource = useOpenLinkSource()
  const [createLinkOpen, setCreateLinkOpen] = useState(false)
  const [createLinkValue, setCreateLinkValue] = useState<Record<string, unknown> | undefined>()

  useEffect(() => {
    // Messages are the critical-path content for this view (first paint of
    // the Messages tab); topic children (partition list / consumer group
    // counts — used by the Partitions/Consumer Groups tabs and the header's
    // summary counts) are secondary. Kick the messages load off first and
    // only start the children fetch once it settles, so both requests don't
    // compete for the same short read-budget window on initial load.
    //
    // loadInitialMessages (not fetchMessages) so a REMOUNT of this tab — which
    // happens on every tab switch, since DataViewPage renders KafkaTopicView
    // only for the active tab — does not browse-overwrite an active "Search
    // topic" session's matches. A brand-new tab still browse-loads normally;
    // a search-active tab keeps its scan results and this resolves immediately,
    // so the children fetch still runs.
    void loadInitialMessages(connId, topic, tabId).finally(() => {
      void fetchTopicChildren(connId, topic, tabId)
    })
  }, [connId, loadInitialMessages, fetchTopicChildren, tabId, topic])

  useEffect(() => {
    void fetchLinks().catch(() => undefined)
  }, [fetchLinks])

  useEffect(() => {
    let current = true
    setProto(null)
    fetchTopicProto(connId, topic)
      .then((attached) => current && setProto(attached))
      // Without it the topic simply reads as before; nothing to report.
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [connId, topic])

  const partitions = useMemo(
    () => (tab?.children ?? []).filter((child) => child.type === 'kafka_partition'),
    [tab?.children]
  )
  const groups = useMemo(
    () => (tab?.children ?? []).filter((child) => child.type === 'kafka_consumer_group'),
    [tab?.children]
  )
  const totalMessages = useMemo(
    () => partitions.reduce((sum, partition) => sum + partition.row_count, 0),
    [partitions]
  )

  const refreshAll = () => {
    void fetchTopicChildren(connId, topic, tabId)
    // Search-aware: re-runs an active search instead of browse-clobbering it.
    void refreshMessages(connId, topic, tabId)
  }

  const topicLinks = useMemo(
    () => links.filter((link) => link.source_conn_id === connId && link.source_scope === topic),
    [links, connId, topic]
  )
  const reverseLinks = useMemo(
    () =>
      links.filter(
        (link) =>
          link.target_conn_id === connId &&
          link.target_kind === 'kafka' &&
          link.target_topic === topic &&
          canReverse(link)
      ),
    [links, connId, topic]
  )

  // Everything else wired up on this connection. Without it a topic with no
  // links of its own showed "No links for this topic" and nothing more, which
  // reads as "this connection has none" rather than "none apply here".
  // Membership is decided by what the link mentions, never by whether it is
  // navigable -- see linkTouchesObject. Using reverseLinks (already narrowed by
  // canReverse) put links pointing straight at this topic under "elsewhere".
  const otherConnectionLinks = useMemo(
    () => connectionLinks(links, connId, links.filter((link) => linkTouchesObject(link, connId, topic, 'kafka'))),
    [links, connId, topic]
  )

  // Point at this topic but cannot be walked back to their source.
  const inboundOnlyLinks = useMemo(
    () =>
      links.filter(
        (link) =>
          link.target_conn_id === connId &&
          link.target_kind === 'kafka' &&
          link.target_topic === topic &&
          !canReverse(link)
      ),
    [links, connId, topic]
  )
  const allConnectionLinks = useMemo(() => connectionLinks(links, connId), [links, connId])

  const handleOpenLink = (link: LinkRecord, value: string) => {
    openLinkTarget(link, value)
  }

  const handleCreateLink = (message: KafkaMessageRow) => {
    let parsedMessage: Record<string, unknown> | undefined
    try {
      const parsed = JSON.parse(message.value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedMessage = parsed as Record<string, unknown>
      }
    } catch {
      parsedMessage = undefined
    }
    setCreateLinkValue(parsedMessage)
    setCreateLinkOpen(true)
  }

  return (
    <div className="flex flex-1 overflow-auto p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <div className="rounded-lg border border-border bg-card">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-4 py-4">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border bg-background">
                <MessagesSquare className="h-4.5 w-4.5 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">Kafka topic</div>
                <h2 className="mt-1 truncate text-lg font-medium text-foreground">{topic}</h2>
                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                  <span>{partitions.length} partitions</span>
                  <span>·</span>
                  <span>~{totalMessages.toLocaleString()} messages</span>
                  <span>·</span>
                  <span>{groups.length} consumer groups</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {/* Reading a contract writes nothing to Kafka, so read-only
                  connections get it too. */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => setProtoOpen(true)}
                title={proto ? `${proto.file_name}: ${proto.message}` : 'Read binary messages with a .proto contract'}
              >
                <FileCode2 className="h-3.5 w-3.5" />
                {proto ? `proto · ${shortMessageName(proto.message)}` : 'Add proto'}
              </Button>
              {readOnly ? (
                <span className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2 py-1 text-xs text-muted-foreground">
                  <Lock className="h-3 w-3" />
                  Read-only
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 bg-amber-500 text-neutral-950 hover:bg-amber-400"
                  onClick={() => setProduceOpen(true)}
                >
                  <Send className="h-3.5 w-3.5" />
                  Produce
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => setExportOpen(true)}
                title="Download chosen fields of the topic's messages as CSV"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" onClick={refreshAll} disabled={tab?.childrenLoading || tab?.scanning}>
                <RefreshCw className={cn('h-3.5 w-3.5', tab?.childrenLoading && 'animate-spin')} />
                Refresh
              </Button>
            </div>
          </div>

          <div className="flex items-center gap-1 px-4 pt-2">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={cn(
                  'flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors',
                  activeTab === id
                    ? 'border-foreground text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
                {id === 'groups' && groups.length > 0 && (
                  <span className="rounded-sm border border-border bg-muted/20 px-1 text-[11px]">{groups.length}</span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Scoped to the tabs actually rendered from the children response:
            Config loads its own schema, and a failed partition load reported
            above the config table would blame the wrong request. */}
        {tab?.childrenError && (activeTab === 'partitions' || activeTab === 'groups') ? (
          <ErrorBanner message={tab.childrenError} onRetry={() => void fetchTopicChildren(connId, topic, tabId)} />
        ) : null}

        {activeTab === 'messages' && (
          <KafkaMessageBrowser
            messages={tab?.messages ?? []}
            loading={tab?.messagesLoading ?? false}
            loadingOlder={tab?.loadingOlder ?? false}
            error={tab?.messagesError ?? null}
            hasMore={tab?.hasMore ?? false}
            partitionCount={partitions.length}
            partitionFilter={tab?.partitionFilter ?? null}
            filterActive={tab?.filterActive ?? false}
            filterConditions={tab?.filterConditions ?? []}
            filterMode={tab?.filterMode ?? 'and'}
            searchActive={tab?.searchActive ?? false}
            searchConditions={tab?.searchConditions ?? []}
            searchMode={tab?.searchMode ?? 'and'}
            deepScanning={tab?.deepScanning ?? false}
            deepScanCanceled={tab?.deepScanCanceled ?? false}
            scanning={tab?.scanning ?? false}
            scanned={tab?.scanned ?? 0}
            scanReached={tab?.scanReached ?? ''}
            topic={topic}
            columns={columns}
            onAddColumn={(path) => addColumn(connId, topic, path)}
            onRemoveColumn={(path) => removeColumn(connId, topic, path)}
            topicMessages={totalMessages}
            scanPartial={tab?.scanPartial ?? false}
            scanLimitReached={tab?.scanLimitReached ?? false}
            seek={{
              offset: tab?.seekOffset ?? '',
              timestamp: tab?.seekTimestamp ?? '',
              toOffset: tab?.seekToOffset ?? '',
              toTimestamp: tab?.seekToTimestamp ?? '',
            }}
            partitionsWindowed={tab?.partitionsWindowed ?? 0}
            partitionsTotal={tab?.partitionsTotal ?? 0}
            onPartitionChange={(partition) => void setPartitionFilter(connId, topic, tabId, partition)}
            onSeekChange={(next) => void setSeek(connId, topic, tabId, next)}
            direction={tab?.direction ?? 'newest'}
            onDirectionChange={(next) => void setDirection(connId, topic, tabId, next)}
            onRefresh={() => void refreshMessages(connId, topic, tabId)}
            onLoadOlder={() => void fetchOlderMessages(connId, topic, tabId)}
            onFilterLoaded={(conditions, mode) => setLoadedFilter(tabId, conditions, mode)}
            onClearFilter={() => clearLoadedFilter(tabId)}
            onSearchTopic={(conditions, mode) => void searchTopic(connId, topic, tabId, conditions, mode)}
            onScanMore={() => void scanMore(connId, topic, tabId)}
            onScanAll={() => void scanAll(connId, topic, tabId)}
            onCancelScanAll={() => cancelScanAll(tabId)}
            onCancelScan={() => cancelScan(tabId)}
            onClearSearch={() => void clearSearch(connId, topic, tabId)}
            links={topicLinks}
            onOpenLink={handleOpenLink}
            onCreateLink={handleCreateLink}
            reverseLinks={reverseLinks}
            onOpenReverse={(link, value) => openLinkSource(link, value)}
            inboundOnlyLinks={inboundOnlyLinks}
            otherConnectionLinks={otherConnectionLinks}
            allConnectionLinks={allConnectionLinks}
            connectionName={connectionName}
          />
        )}

        {activeTab === 'partitions' &&
          (tab?.childrenLoading && partitions.length === 0 ? (
            <LoadingSkeleton variant="table" />
          ) : (
            <KafkaPartitionsTable partitions={partitions} />
          ))}

        {activeTab === 'groups' &&
          (tab?.childrenLoading && groups.length === 0 ? (
            <LoadingSkeleton variant="table" />
          ) : (
            <KafkaConsumerGroups groups={groups} onReset={readOnly ? undefined : setResetGroup} />
          ))}

        <KafkaResetOffsetsDialog
          connId={connId}
          topic={topic}
          group={resetGroup}
          partitions={partitions}
          production={production}
          onOpenChange={(open) => !open && setResetGroup(null)}
          onReset={() => void fetchTopicChildren(connId, topic, tabId)}
        />

        {activeTab === 'config' && <KafkaTopicConfig connId={connId} topic={topic} />}
      </div>

      {/* Mounted only while open, so every open starts from the tab as it is:
          its partition, its time seek on the side the direction gives it, the
          applied search or filter, and the table's columns. */}
      {exportOpen && (
        <KafkaExportDialog
          onOpenChange={setExportOpen}
          connId={connId}
          topic={topic}
          partitionCount={partitions.length}
          initialFields={columns}
          initialScope={{
            partition: tab?.partitionFilter ?? null,
            from: rfc3339ToLocalInput(tab?.seekTimestamp ?? ''),
            to: rfc3339ToLocalInput(tab?.seekToTimestamp ?? ''),
            ...(tab?.searchActive
              ? { conditions: tab.searchConditions, mode: tab.searchMode }
              : tab?.filterActive
                ? { conditions: tab.filterConditions, mode: tab.filterMode }
                : { conditions: [], mode: 'and' as const }),
          }}
          messages={tab?.messages ?? []}
          startDownload={(fields, filters) => {
            const id = newExportId()
            trackExport({ id, connection_id: connId, topic, fields })
            return kafkaFieldExportUrl(connId, topic, fields, filters, id)
          }}
        />
      )}

      <KafkaProduceModal
        open={produceOpen}
        connId={connId}
        topic={topic}
        partitionCount={partitions.length}
        onOpenChange={setProduceOpen}
        onProduced={() => {
          void fetchTopicChildren(connId, topic, tabId)
          // Same search-aware refresh: producing while a search is active re-runs
          // the search rather than silently discarding it for a browse page.
          void refreshMessages(connId, topic, tabId)
        }}
      />

      <KafkaProtoDialog
        open={protoOpen}
        onOpenChange={setProtoOpen}
        connId={connId}
        topic={topic}
        proto={proto}
        onChanged={(next) => {
          setProto(next)
          // Loaded messages were read with the old contract, or none.
          void refreshMessages(connId, topic, tabId)
        }}
      />

      <CreateLinkDialog
        open={createLinkOpen}
        sourceConnId={connId}
        sourceKind="kafka"
        sourceScope={topic}
        sourceFieldValue={createLinkValue}
        onOpenChange={setCreateLinkOpen}
      />
    </div>
  )
}
