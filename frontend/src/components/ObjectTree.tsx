import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Braces,
  CircleDot,
  Database,
  Download,
  Eye,
  Folder,
  FolderOpen,
  Hash,
  List,
  ListOrdered,
  MessagesSquare,
  MoreHorizontal,
  Plus,
  Search,
  Table2,
  Zap,
} from 'lucide-react'
import { CreateTableForm } from '@/components/DDL/CreateTableForm'
import { EmptyState } from '@/components/EmptyState'
import { ErrorBanner } from '@/components/ErrorBanner'
import { LoadingSkeleton } from '@/components/LoadingSkeleton'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { buildRedisTree, type RedisTreeNode } from '@/lib/redisTree'
import { collectNodeIds, exportFileName, formatIdList } from '@/lib/redisKeyExport'
import { downloadTextFile } from '@/lib/tableExport'
import { cn } from '@/lib/utils'
import { normalizeVisibleSchemasSelection } from '@/lib/objectTreeVisibleSchemas'
import { getObjectTypeLabel } from '@/lib/objectTypes'
import { useConnectionStore } from '@/stores/connections'
import { useDataStore } from '@/stores/data'
import { useToastStore } from '@/stores/toast'
import { useWorkspaceStore } from '@/stores/workspace'
import type { DDLColumnInput, ObjectItem, ObjectType } from '@/types/api'
import { findConnection } from '@/lib/databaseConnection'

interface SchemaChildGroup {
  primaryItems: ObjectItem[]
  indexesByParent: Map<string, ObjectItem[]>
  unattachedIndexes: ObjectItem[]
}

interface ObjectTreeProps {
  connId: string
  // Page the opened tabs should stay on when the tree views a sibling database.
  anchorConnId?: string
}

function buildTreeKey(connId: string, path = ''): string {
  return `${connId}::${path}`
}

function equalSchemaLists(left: string[] | null, right: string[] | null) {
  if (left === right) return true
  if (left === null || right === null) return false
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function groupSchemaChildren(items: ObjectItem[], showTables: boolean): SchemaChildGroup {
  const indexesByParent = new Map<string, ObjectItem[]>()
  const unattachedIndexes: ObjectItem[] = []

  items.forEach((item) => {
    if (item.type !== 'index') {
      return
    }
    if (!item.parent_name) {
      unattachedIndexes.push(item)
      return
    }
    const existing = indexesByParent.get(item.parent_name) ?? []
    existing.push(item)
    indexesByParent.set(item.parent_name, existing)
  })

  const primaryItems = items.filter((item) => {
    if (item.type === 'index') {
      return false
    }
    if (item.type === 'table' && !showTables) {
      return indexesByParent.has(item.name)
    }
    return true
  })

  indexesByParent.forEach((indexes, parentName) => {
    const hasVisibleParent = primaryItems.some((item) => item.type === 'table' && item.name === parentName)
    if (!hasVisibleParent) {
      unattachedIndexes.push(...indexes)
      indexesByParent.delete(parentName)
    }
  })

  return { primaryItems, indexesByParent, unattachedIndexes }
}

function formatCount(n: number) {
  if (n >= 1000000) return `~${(n / 1000000).toFixed(1)}M`
  if (n >= 1000) return `~${(n / 1000).toFixed(0)}K`
  return `${n}`
}

function formatRedisTTL(ttlSeconds?: number) {
  if (ttlSeconds === undefined || ttlSeconds === null || ttlSeconds === -2) {
    return null
  }
  if (ttlSeconds === -1) {
    return 'No TTL'
  }

  const seconds = Math.max(0, Math.floor(ttlSeconds))
  if (seconds >= 86400) {
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  if (seconds >= 60) {
    const minutes = Math.floor(seconds / 60)
    const remaining = seconds % 60
    return remaining > 0 ? `${minutes}m ${remaining}s` : `${minutes}m`
  }
  return `${seconds}s`
}

function getIcon(type: string, expanded?: boolean) {
  switch (type) {
    case 'schema':
      return expanded ? (
        <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
      ) : (
        <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
      )
    case 'namespace':
      return expanded ? (
        <FolderOpen className="h-4 w-4 shrink-0 text-muted-foreground" />
      ) : (
        <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
      )
    case 'table':
      return <Table2 className="h-4 w-4 shrink-0 text-blue-500" />
    case 'view':
      return <Eye className="h-4 w-4 shrink-0 text-purple-500" />
    case 'index':
      return <Zap className="h-4 w-4 shrink-0 text-yellow-500" />
    case 'redis_string':
      return <Database className="h-4 w-4 shrink-0 text-red-500" />
    case 'redis_hash':
      return <Hash className="h-4 w-4 shrink-0 text-emerald-500" />
    case 'redis_list':
      return <List className="h-4 w-4 shrink-0 text-sky-500" />
    case 'redis_set':
      return <CircleDot className="h-4 w-4 shrink-0 text-violet-500" />
    case 'redis_zset':
      return <ListOrdered className="h-4 w-4 shrink-0 text-pink-500" />
    case 'redis_stream':
      return <Activity className="h-4 w-4 shrink-0 text-muted-foreground" />
    case 'redis_json':
      return <Braces className="h-4 w-4 shrink-0 text-cyan-500" />
    case 'kafka_topic':
      return <MessagesSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
    default:
      return <Table2 className="h-4 w-4 shrink-0 text-muted-foreground" />
  }
}

export function ObjectTree({ connId, anchorConnId }: ObjectTreeProps) {
  const connections = useConnectionStore((state) => state.connections)
  const updateVisibleSchemas = useConnectionStore((state) => state.updateVisibleSchemas)
  const treeItems = useWorkspaceStore((state) => state.treeItems)
  const keyPattern = useWorkspaceStore((state) => state.keyPatternByConnection[connId] ?? '')
  const treeCursors = useWorkspaceStore((state) => state.treeCursors)
  const treeLoadingByKey = useWorkspaceStore((state) => state.treeLoadingByKey)
  const treeErrorByKey = useWorkspaceStore((state) => state.treeErrorByKey)
  const treeLoadedByKey = useWorkspaceStore((state) => state.treeLoadedByKey)
  const expandedSchemas = useWorkspaceStore((state) => state.expandedSchemas)
  const treeVisibility = useWorkspaceStore((state) => state.treeVisibility)
  const visibleSchemasByConnection = useWorkspaceStore((state) => state.visibleSchemasByConnection)
  const fetchTree = useWorkspaceStore((state) => state.fetchTree)
  const refreshTree = useWorkspaceStore((state) => state.refreshTree)
  const toggleSchema = useWorkspaceStore((state) => state.toggleSchema)
  const scanMoreKeys = useWorkspaceStore((state) => state.scanMoreKeys)
  const setVisibleSchemas = useWorkspaceStore((state) => state.setVisibleSchemas)
  const openTab = useWorkspaceStore((state) => state.openTab)
  const ddl = useDataStore((state) => state.ddl)
  const pushToast = useToastStore((state) => state.push)
  const [createTableSchema, setCreateTableSchema] = useState<string | null>(null)
  const [isCreatingTable, setIsCreatingTable] = useState(false)
  const [topicSearch, setTopicSearch] = useState('')
  const [tableSearch, setTableSearch] = useState('')
  const tableNeedle = tableSearch.trim().toLowerCase()
  // Exports what the tree is showing, with no request at all: these keys are
  // already here, and the scan that would re-find them walks the whole keyspace
  // because Redis has no index by prefix. Nothing to make concurrent, and
  // nothing to wait for.
  const exportNamespace = (node: RedisTreeNode) => {
    const separator = currentConnection?.redis_config?.separator || ':'
    const ids = collectNodeIds(node, node.path, separator)
    const name = exportFileName(node.path)
    downloadTextFile(name, 'application/json', formatIdList(ids))

    // The tree holds a page of the keyspace, not all of it. Saying so turns a
    // short list from a wrong answer into a known one — and names the control
    // that makes it longer.
    const partial = Boolean(treeCursors[rootKey])
    pushToast({
      tone: 'success',
      title: 'Keys exported',
      message: partial
        ? `${name} — ${ids.length.toLocaleString()} ids loaded so far. “Scan more keys” finds the rest.`
        : `${name} — ${ids.length.toLocaleString()} ids`,
    })
  }


  useEffect(() => {
    void fetchTree(connId)
  }, [connId, fetchTree])

  const currentConnection = findConnection(connections, connId)
  const isRedisConnection = currentConnection?.type === 'redis'
  const isKafkaConnection = currentConnection?.type === 'kafka'
  const rootKey = buildTreeKey(connId)
  const rootItems = useMemo(() => treeItems[rootKey] ?? [], [rootKey, treeItems])
  // One flat page in, the whole hierarchy out. Rebuilt only when the page or the
  // separator changes, so expanding a namespace never recomputes it.
  const redisTree = useMemo(
    () => buildRedisTree(rootItems, currentConnection?.separator || ':'),
    [rootItems, currentConnection?.separator]
  )
  const rootLoading = treeLoadingByKey[rootKey] ?? false
  const rootError = treeErrorByKey[rootKey] ?? null
  const rootLoaded = treeLoadedByKey[rootKey] ?? false

  const availableSchemas = useMemo(
    () => rootItems.filter((item) => item.type === 'schema').map((item) => item.name),
    [rootItems]
  )
  const persistedVisibleSchemas = currentConnection?.visible_schemas ?? null
  const visibleSchemaSelection = visibleSchemasByConnection[connId] ?? persistedVisibleSchemas
  const normalizedVisibleSchemas = useMemo(
    () => normalizeVisibleSchemasSelection(availableSchemas, visibleSchemaSelection),
    [availableSchemas, visibleSchemaSelection]
  )
  const visibleSchemaSet = useMemo(
    () => new Set(normalizedVisibleSchemas ?? availableSchemas),
    [availableSchemas, normalizedVisibleSchemas]
  )
  const filteredRootItems = useMemo(
    () => rootItems.filter((item) => item.type !== 'schema' || visibleSchemaSet.has(item.name)),
    [rootItems, visibleSchemaSet]
  )

  useEffect(() => {
    if (isRedisConnection || !treeItems[buildTreeKey(connId)] || visibleSchemaSelection === null) {
      return
    }
    if (equalSchemaLists(visibleSchemaSelection, normalizedVisibleSchemas)) {
      return
    }

    setVisibleSchemas(connId, normalizedVisibleSchemas)
    if (!equalSchemaLists(persistedVisibleSchemas, normalizedVisibleSchemas)) {
      void updateVisibleSchemas(connId, normalizedVisibleSchemas).catch((error: Error) => {
        pushToast({
          tone: 'error',
          title: 'Schema filter sync failed',
          message: error.message,
        })
      })
    }
  }, [
    connId,
    isRedisConnection,
    normalizedVisibleSchemas,
    persistedVisibleSchemas,
    pushToast,
    setVisibleSchemas,
    treeItems,
    updateVisibleSchemas,
    visibleSchemaSelection,
  ])

  // A table search covers every visible schema, so the ones never opened are
  // loaded once it starts.
  useEffect(() => {
    if (!tableNeedle || isRedisConnection || isKafkaConnection) return
    for (const item of filteredRootItems) {
      const key = buildTreeKey(connId, item.name)
      if (item.type === 'schema' && !treeItems[key] && !treeLoadingByKey[key] && !treeErrorByKey[key]) {
        void fetchTree(connId, item.name)
      }
    }
  }, [tableNeedle, isRedisConnection, isKafkaConnection, filteredRootItems, connId, treeItems, treeLoadingByKey, treeErrorByKey, fetchTree])

  // What a schema shows: everything, or only what the table search matches. A
  // match is on the name or on schema.name, so "public.seg" narrows by schema.
  const schemaContents = (schema: string) => {
    const visibleChildren = getVisibleChildren(treeItems[buildTreeKey(connId, schema)] || [])
    const grouped = groupSchemaChildren(visibleChildren, treeVisibility.showTables)
    if (!tableNeedle) return { visibleChildren, ...grouped }
    const matches = (child: ObjectItem) =>
      child.name.toLowerCase().includes(tableNeedle) || `${schema}.${child.name}`.toLowerCase().includes(tableNeedle)
    return {
      visibleChildren,
      indexesByParent: grouped.indexesByParent,
      primaryItems: grouped.primaryItems.filter(matches),
      unattachedIndexes: grouped.unattachedIndexes.filter(matches),
    }
  }
  const handleNodeClick = (path: string) => {
    toggleSchema(connId, path)
    if (!expandedSchemas.has(buildTreeKey(connId, path)) && !treeItems[buildTreeKey(connId, path)]) {
      void fetchTree(connId, path)
    }
  }

  const getVisibleChildren = (items: ObjectItem[]) =>
    items.filter((child) => {
      if (child.type === 'table') return treeVisibility.showTables
      if (child.type === 'view') return treeVisibility.showViews
      if (child.type === 'index') return treeVisibility.showIndexes
      return true
    })

  const submitCreateTable = async (schema: string, payload: { object: string; columns: DDLColumnInput[] }) => {
    setIsCreatingTable(true)
    try {
      await ddl(connId, {
        type: 'create_table',
        schema,
        object: payload.object,
        params: { columns: payload.columns },
      })
      await refreshTree(connId)
      pushToast({
        tone: 'success',
        title: 'Table created',
        message: `${schema}.${payload.object} is now available in the object tree.`,
      })
      setCreateTableSchema(null)
    } catch (error) {
      const message = (error as Error).message
      pushToast({ tone: 'error', title: 'Create table failed', message })
      throw error
    } finally {
      setIsCreatingTable(false)
    }
  }

  const renderPgIndexItem = (item: ObjectItem, nested = false) => (
    <button
      key={`${item.schema}.${item.name}`}
      type="button"
      onClick={() => openTab(connId, `${item.schema}.${item.name}`, 'index', { anchorConnId })}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${nested ? 'pl-3' : ''}`}
      title={item.parent_name ? `${item.name} on ${item.parent_name}` : item.name}
    >
      {getIcon(item.type)}
      <span className="truncate">{item.name}</span>
    </button>
  )

  const renderPgLeafItem = (item: ObjectItem, childIndexes: ObjectItem[] = []) => {
    if (item.type === 'schema') {
      return null
    }

    const objectKey = `${item.schema}.${item.name}`

    return (
      <div key={objectKey}>
        <button
          type="button"
      onClick={() => openTab(connId, objectKey, item.type as ObjectType, { anchorConnId })}
          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
        >
          {getIcon(item.type)}
          <span className="truncate">{item.name}</span>
          {item.row_count > 0 && (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{formatCount(item.row_count)}</span>
          )}
        </button>
        {item.type === 'table' && childIndexes.length > 0 && (
          <div className="ml-4 border-l border-border/70 pl-2">
            {childIndexes.map((indexItem) => renderPgIndexItem(indexItem, true))}
          </div>
        )}
      </div>
    )
  }

  const renderPgSchemaNode = (item: ObjectItem) => {
    const nodePath = item.name
    const childKey = buildTreeKey(connId, nodePath)
    const filtering = tableNeedle !== ''
    // A search opens every schema it looks in.
    const expanded = filtering || expandedSchemas.has(childKey)
    const children = treeItems[childKey] || []
    const { visibleChildren, ...groupedChildren } = schemaContents(nodePath)
    const schemaLoading = expanded && Boolean(treeLoadingByKey[childKey])
    const schemaError = expanded ? treeErrorByKey[childKey] : null
    const schemaLoaded = treeLoadedByKey[childKey] ?? false
    if (
      filtering &&
      schemaLoaded &&
      !schemaError &&
      groupedChildren.primaryItems.length === 0 &&
      groupedChildren.unattachedIndexes.length === 0
    ) {
      return null
    }

    return (
      <div key={item.name}>
        <div className="group flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleNodeClick(nodePath)}
            className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
          >
            {getIcon('schema', expanded)}
            <span className="truncate">{item.name}</span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-muted-foreground opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
                aria-label={`Schema actions for ${item.name}`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuLabel>Schema Actions</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setCreateTableSchema(item.name)}>
                <Plus className="mr-2 h-3.5 w-3.5" />
                Create Table
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {expanded && (
          <div className="ml-4 border-l border-border pl-1">
            {schemaLoading && <LoadingSkeleton variant="tree" />}
            {!schemaLoading && schemaError && (
              <div className="mt-2">
                <ErrorBanner message={schemaError} onRetry={() => void fetchTree(connId, nodePath)} />
              </div>
            )}
            {!filtering && !schemaLoading && !schemaError && schemaLoaded && children.length === 0 && <EmptyState variant="no_tables" compact className="mt-2" />}
            {!filtering && !schemaLoading && !schemaError && schemaLoaded && children.length > 0 && visibleChildren.length === 0 && (
              <EmptyState
                variant="no_tables"
                compact
                className="mt-2"
                title="No visible objects"
                description="This schema has objects, but the current tree filters hide them."
              />
            )}
            {groupedChildren.primaryItems.map((child) =>
              renderPgLeafItem(child, groupedChildren.indexesByParent.get(child.name) ?? [])
            )}
            {groupedChildren.unattachedIndexes.length > 0 && (
              <div className="mt-2 space-y-1 rounded-sm border border-dashed border-border/70 bg-muted/10 px-2 py-2">
                <div className="px-1 text-[11px] text-muted-foreground">
                  Unattached indexes
                </div>
                <div className="space-y-0.5">
                  {groupedChildren.unattachedIndexes.map((indexItem) => renderPgIndexItem(indexItem))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const renderRedisLeafItem = (item: ObjectItem, nested = false) => {
    const objectKey = item.path ?? item.name
    const ttl = formatRedisTTL(item.ttl_seconds)

    return (
      <button
        key={`${item.type}:${objectKey}`}
        type="button"
        onClick={() => openTab(connId, objectKey, item.type as ObjectType, { ttlSeconds: item.ttl_seconds, anchorConnId })}
        className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted ${nested ? 'pl-3' : ''}`}
        title={objectKey}
      >
        {getIcon(item.type)}
        <span className="truncate">{item.name}</span>
        <span className="rounded-sm border border-border bg-muted/20 px-1.5 py-0.5 text-[11px] text-muted-foreground">
          {getObjectTypeLabel(item.type)}
        </span>
        {ttl && (
          <span
            className={`ml-auto shrink-0 rounded-sm border px-1.5 py-0.5 text-[11px] font-mono ${
              ttl === 'No TTL'
                ? 'border-border bg-muted/20 text-muted-foreground'
                : item.ttl_seconds !== undefined && item.ttl_seconds > 0 && item.ttl_seconds < 300
                  ? 'border-red-500/20 bg-red-500/5 text-red-500'
                  : item.ttl_seconds !== undefined && item.ttl_seconds < 3600
                    ? 'border-amber-500/20 bg-amber-500/5 text-amber-500'
                    : 'border-emerald-500/20 bg-emerald-500/5 text-emerald-500'
            }`}
          >
            {ttl}
          </span>
        )}
      </button>
    )
  }

  // A non-empty cursor means the scan was cut short by the per-page budget, so
  // more keys exist than the single page we load. We never paginate further in
  // the tree: the user queries large prefixes from the console instead.
  // buildTreeKey(connId) is the `${connId}::` prefix every level of this tree
  // shares, so startsWith identifies this connection's keys and the inequality
  // drops the root itself.
  // The scan stops on a budget, not at the end of the keyspace, so a non-empty
  // cursor means "there is more where this came from". Continuing appends to the
  // tree rather than replacing it, so counts grow as the picture fills in.
  const renderScanMore = () => {
    if (!treeCursors[rootKey]) {
      return null
    }
    const scanning = treeLoadingByKey[rootKey] ?? false

    return (
      <div className="mt-2 space-y-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 w-full gap-1.5 font-mono text-[11px]"
          disabled={scanning}
          onClick={() => void scanMoreKeys(connId)}
        >
          <Search className={cn('h-3.5 w-3.5', scanning && 'animate-pulse')} />
          {scanning ? 'Scanning…' : 'Scan more keys'}
        </Button>
        {/* Suppressed at zero, where the empty state above already says the
            scan came up short — "0 loaded" under it reads as a second finding. */}
        {rootItems.length > 0 && (
          <div className="px-1 text-[11px] text-muted-foreground">
            {formatCount(rootItems.length)} loaded{keyPattern ? ` matching ${keyPattern}` : ''} — the scan stopped on
            its budget, not at the end of the keyspace.
          </div>
        )}
      </div>
    )
  }

  const renderRedisNamespaceNode = (node: RedisTreeNode) => {
    const childKey = buildTreeKey(connId, node.path)
    const expanded = expandedSchemas.has(childKey)

    return (
      <div key={`namespace:${node.path}`}>
        <div className="group/ns flex items-center gap-1 rounded hover:bg-muted">
          <button
            type="button"
            onClick={() => toggleSchema(connId, node.path)}
            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-sm"
          >
            {getIcon('namespace', expanded)}
            <span className="truncate">{node.name}</span>
            <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
              {formatCount(node.keyCount)} keys
            </span>
          </button>
          {/* Sample data is the point: a thousand ids copied out of the tree by
              hand is the job this replaces. Shown on hover so the row still
              reads as a folder. */}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              exportNamespace(node)
            }}
            title={`Save every id under ${node.path} as ${exportFileName(node.path)}`}
            aria-label={`Export ${node.path} keys as JSON`}
            className="mr-1 shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover/ns:opacity-100"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </div>
        {expanded && (
          <div className="ml-4 border-l border-border pl-1">
            {node.namespaces.map(renderRedisNamespaceNode)}
            {node.keys.map((child) => renderRedisLeafItem(child))}
          </div>
        )}
      </div>
    )
  }

  const renderKafkaTopicItem = (item: ObjectItem) => {
    const partitions = typeof item.meta?.partitions === 'number' ? item.meta.partitions : 0

    return (
      <button
        key={`topic:${item.name}`}
        type="button"
        onClick={() => openTab(connId, item.path ?? item.name, 'kafka_topic', { anchorConnId })}
        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
        title={item.name}
      >
        {getIcon('kafka_topic')}
        <span className="truncate">{item.name}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {partitions}p
          </span>
          {item.row_count > 0 && (
            <span className="font-mono text-[11px] text-muted-foreground">{formatCount(item.row_count)}</span>
          )}
        </span>
      </button>
    )
  }

  // Computed here, after getVisibleChildren: schemaContents reads it.
  const tableMatches = tableNeedle
    ? filteredRootItems.flatMap((item) => (item.type === 'schema' ? schemaContents(item.name).primaryItems : []))
    : []
  const tableSearchPending =
    tableNeedle !== '' &&
    filteredRootItems.some((item) => item.type === 'schema' && !treeLoadedByKey[buildTreeKey(connId, item.name)])

  const visibleKafkaTopics = isKafkaConnection
    ? rootItems.filter((item) => item.name.toLowerCase().includes(topicSearch.trim().toLowerCase()))
    : []

  if (rootLoading && rootItems.length === 0) {
    return <LoadingSkeleton variant="tree" />
  }

  if (!rootLoaded && !rootError && rootItems.length === 0) {
    return <LoadingSkeleton variant="tree" />
  }

  if (rootError && rootItems.length === 0) {
    return (
      <div className="space-y-3">
        <ErrorBanner message={rootError} onRetry={() => void fetchTree(connId)} />
        <EmptyState
          variant="no_tables"
          compact
          title={isRedisConnection ? 'Redis tree unavailable' : 'Connection unavailable'}
          description={
            isRedisConnection
              ? 'The Redis namespace tree could not be loaded. Check the Redis connector implementation and connection access.'
              : 'The object tree could not be loaded. Check the database host, credentials, and network access.'
          }
        />
      </div>
    )
  }

  if (!rootLoading && !rootError && rootLoaded && rootItems.length === 0) {
    // A cursor means the scan ran out of budget rather than reaching the end of
    // the keyspace, so "no keys" is only true of the slice that was scanned.
    // The continue control lives in the main render below, which this early
    // return never reaches — and a selective filter that matches nothing in the
    // first page is exactly when it is needed, so it is offered here too.
    // Without this, the rarer the key, the more certainly the button vanished.
    const scanIncomplete = isRedisConnection && Boolean(treeCursors[rootKey])

    return (
      <div className="space-y-3">
        <EmptyState
          variant="no_tables"
          compact
          title={
            scanIncomplete
              ? 'No match in the scanned range'
              : isRedisConnection
                ? 'No Redis keys loaded'
                : isKafkaConnection
                  ? 'No topics'
                  : undefined
          }
          description={
            scanIncomplete
              ? 'Nothing matched in the part of the keyspace scanned so far. Keep scanning to look further.'
              : isRedisConnection
                ? 'The Redis connector has not returned any namespace or key nodes yet.'
                : isKafkaConnection
                  ? 'The cluster has no non-internal topics yet.'
                  : undefined
          }
        />
        {scanIncomplete && renderScanMore()}
      </div>
    )
  }

  if (!isRedisConnection && !rootLoading && rootLoaded && rootItems.length > 0 && filteredRootItems.length === 0) {
    return (
      <EmptyState
        variant="no_tables"
        compact
        title="No schemas visible"
        description="Click the schema filter to enable one or more schemas for this connection."
      />
    )
  }

  if (isKafkaConnection) {
    return (
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={topicSearch}
            onChange={(event) => setTopicSearch(event.target.value)}
            placeholder="Filter topics"
            className="h-8 w-full rounded-sm border border-border bg-background pl-7 pr-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-foreground/30"
          />
        </div>
        <div className="space-y-0.5">
          {visibleKafkaTopics.map(renderKafkaTopicItem)}
          {visibleKafkaTopics.length === 0 && (
            <EmptyState
              variant="no_tables"
              compact
              title="No topics match"
              description="Adjust the filter or refresh the connection."
            />
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      {!isRedisConnection && (
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={tableSearch}
            onChange={(event) => setTableSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setTableSearch('')
              } else if (event.key === 'Enter' && tableMatches.length > 0) {
                // The exact name first, then one that starts with the text: "users"
                // opens users, not segment_users above it.
                const rank = (item: ObjectItem) => {
                  const name = item.name.toLowerCase()
                  return name === tableNeedle ? 0 : name.startsWith(tableNeedle) ? 1 : 2
                }
                const best = tableMatches.reduce((a, b) => (rank(b) < rank(a) ? b : a))
                openTab(connId, `${best.schema}.${best.name}`, best.type as ObjectType, { anchorConnId })
              }
            }}
            placeholder="Filter tables"
            aria-label="Filter tables"
            spellCheck={false}
            className="h-8 w-full rounded-sm border border-border bg-background pl-7 pr-2 font-mono text-xs outline-none placeholder:text-muted-foreground focus:border-foreground/30"
          />
          {tableNeedle && !tableSearchPending && (
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[11px] tabular-nums text-muted-foreground">
              {tableMatches.length}
            </span>
          )}
        </div>
      )}
      <div className="space-y-0.5">
        {isRedisConnection
          ? [
              ...redisTree.namespaces.map(renderRedisNamespaceNode),
              ...redisTree.keys.map((item) => renderRedisLeafItem(item)),
            ]
          : filteredRootItems.map((item) => renderPgSchemaNode(item))}
        {!isRedisConnection && tableNeedle && !tableSearchPending && tableMatches.length === 0 && (
          <EmptyState
            variant="no_tables"
            compact
            title="No tables match"
            description="Only the schemas turned on in the schema filter are searched."
          />
        )}
        {/* The root notice is suppressed while an open namespace is already
            showing the same sentence: two identical warnings a few rows apart
            read as two different problems. The namespace one is kept because it
            names which level is incomplete. */}
        {isRedisConnection && renderScanMore()}
      </div>
      {!isRedisConnection && (
        <CreateTableForm
          open={createTableSchema !== null}
          schema={createTableSchema ?? 'public'}
          saving={isCreatingTable}
          onOpenChange={(open) => {
            if (!open) {
              setCreateTableSchema(null)
            }
          }}
          onSubmit={(payload) => submitCreateTable(createTableSchema ?? 'public', payload)}
        />
      )}
    </>
  )
}
