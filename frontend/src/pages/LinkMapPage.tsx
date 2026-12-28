import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ConnectionChips } from '@/components/ConnectionChips'
import { EmptyState } from '@/components/EmptyState'
import { AroundView } from '@/components/map/AroundView'
import { GroupsView } from '@/components/map/GroupsView'
import { LayersView } from '@/components/map/LayersView'
import { LayerToggle } from '@/components/map/LayerToggle'
import { MapSearch } from '@/components/map/MapSearch'
import { NodeIcon } from '@/components/map/NodeIcon'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { findConnection } from '@/lib/databaseConnection'
import {
  buildLinkMap,
  databasesToRead,
  filterLinkMap,
  mapConnectionId,
  mapPath,
  nodeText,
  readNodeId,
} from '@/lib/linkMap'
import { ALL, groupLinkMap, onlyNodes, shownLabel, shownNodes } from '@/lib/linkMapGroups'
import { LINE_UP } from '@/lib/linkMapLayout'
import { useConnectionStore } from '@/stores/connections'
import { useLinkMapStore } from '@/stores/linkMap'
import { useLinksStore } from '@/stores/links'
import { useWorkspaceStore } from '@/stores/workspace'

const EVERYTHING = 'everything'
const CRUMBS = 4

interface MapHistory {
  /** The objects that were in the centre before this one. */
  trail?: string[]
  /** What was shown before the map was narrowed. */
  up?: string[][]
}

export default function LinkMapPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const connections = useConnectionStore((state) => state.connections)
  const connectionsLoaded = useConnectionStore((state) => state.loadedOnce)
  const fetchConnections = useConnectionStore((state) => state.fetch)
  const links = useLinksStore((state) => state.links)
  const linksLoaded = useLinksStore((state) => state.loaded)
  const fetchLinks = useLinksStore((state) => state.fetch)
  const openConnections = useWorkspaceStore((state) => state.openConnectionIds)
  const { keys, keyErrors, reading, columnErrors, readKeys, readColumns, setPath } = useLinkMapStore()
  const [showLinks, setShowLinks] = useState(true)
  const [showKeys, setShowKeys] = useState(true)
  const [error, setError] = useState('')

  const ready = connectionsLoaded && linksLoaded
  const asked = params.get('conn')
  const connId = asked && mapConnectionId(connections, asked)
  const at = params.get('at')
  const centre = useMemo(() => {
    const node = readNodeId(at)
    if (!node) return null
    // The same table under the other id of its database.
    const own = mapConnectionId(connections, node.connId)
    return readNodeId(`${node.kind}:${own}:${node.scope}`)
  }, [at, connections])
  const { trail, up } = useMemo(() => {
    const state = location.state as MapHistory | null
    return { trail: state?.trail ?? [], up: state?.up ?? [] }
  }, [location.state])
  const show = useMemo(() => params.getAll('show'), [params])

  useEffect(() => {
    Promise.all([connectionsLoaded || fetchConnections(), linksLoaded || fetchLinks()]).catch((reason) =>
      setError(reason instanceof Error ? reason.message : String(reason))
    )
  }, [connectionsLoaded, fetchConnections, linksLoaded, fetchLinks])
  useEffect(() => setPath(mapPath(asked, at, show)), [asked, at, show, setPath])

  const databases = useMemo(
    () => (ready ? databasesToRead(connections, links, openConnections, connId, centre) : []),
    [ready, connections, links, openConnections, connId, centre]
  )
  const databaseList = databases.join(' ')
  useEffect(() => {
    if (showKeys) for (const id of databaseList.split(' ').filter(Boolean)) void readKeys(id)
  }, [databaseList, showKeys, readKeys])

  const whole = useMemo(() => buildLinkMap(connections, links, keys), [connections, links, keys])
  const drawn = useMemo(
    () => filterLinkMap(whole, { links: showLinks, keys: showKeys, connId: centre ? null : connId }),
    [whole, showLinks, showKeys, centre, connId]
  )

  const groups = useMemo(() => groupLinkMap(whole), [whole])
  const shown = useMemo(() => shownNodes(whole, groups, show), [whole, groups, show])
  const visible = useMemo(() => (shown ? onlyNodes(drawn, shown) : drawn), [drawn, shown])
  const drawnGroups = useMemo(
    () => groups.filter((group) => group.nodes.some((id) => drawn.nodes.has(id))),
    [groups, drawn]
  )
  // More than fits a screen starts as groups.
  const grouped = !shown && drawn.nodes.size > LINE_UP && drawnGroups.length > 1

  const showOnly = useCallback(
    (ids: string[]) => navigate(mapPath(asked, null, ids), { state: { up: [...up, show] } }),
    [navigate, asked, up, show]
  )
  const goTo = useCallback(
    (id: string) => {
      const before = centre && centre.id !== id ? [...trail, centre.id] : trail
      const cut = before.indexOf(id)
      navigate(mapPath(asked, id, show), { state: { trail: cut < 0 ? before : before.slice(0, cut), up } })
    },
    [navigate, asked, centre, trail, show, up]
  )
  const goBack = () => {
    if (trail.length > 0) return goTo(trail[trail.length - 1])
    if (centre) return navigate(mapPath(asked, null, show), { state: { up } })
    if (shown) return navigate(mapPath(asked, null, up[up.length - 1]), { state: { up: up.slice(0, -1) } })
    navigate(connId ? `/connections/${connId}` : '/')
  }

  const name = (id: string) => findConnection(connections, id)?.name ?? id
  const onMap = new Set([...whole.nodes.values()].map((node) => node.connId))
  const scopes = connections.filter((item) => item.type === 'postgres' || onMap.has(item.id) || item.id === connId)
  if (connId && !scopes.some((item) => item.id === connId)) {
    const derived = findConnection(connections, connId)
    if (derived) scopes.push(derived)
  }
  // A table that points to itself has no line.
  const lines = visible.edges.filter((edge) => edge.from !== edge.to).length
  const busy = reading.filter((id) => databases.includes(id))
  const failed = showKeys ? databases.filter((id) => keyErrors[id]) : []

  return (
    <div className="flex h-screen flex-col bg-background">
      <ConnectionChips onMap />
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
        <button
          type="button"
          onClick={goBack}
          className="flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>
        <h1 className="text-sm font-medium">Map</h1>
        <Select
          value={connId ?? EVERYTHING}
          onValueChange={(value) => navigate(mapPath(value === EVERYTHING ? null : value))}
        >
          <SelectTrigger className="h-8 w-56 text-xs" aria-label="What the map shows">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EVERYTHING} className="text-xs">
              Everything
            </SelectItem>
            {scopes.map((item) => (
              <SelectItem key={item.id} value={item.id} className="text-xs">
                <span className="flex items-center gap-2">
                  <NodeIcon connId={item.id} className="h-3.5 w-3.5" />
                  <span className="truncate">{item.name}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-1">
          <LayerToggle label="Foreign keys" on={showKeys} lineClass="bg-muted-foreground" onChange={setShowKeys} />
          <LayerToggle label="Links" on={showLinks} lineClass="bg-amber-500" onChange={setShowLinks} />
        </div>
        <MapSearch map={whole} onPick={goTo} />
      </div>

      {(centre || shown) && ready && (
        <nav aria-label="Path" className="flex h-10 shrink-0 items-center gap-2 px-7 text-xs text-muted-foreground">
          <button type="button" className="hover:text-foreground" onClick={() => navigate(mapPath(asked))}>
            {connId ? name(connId) : 'Everything'}
          </button>
          {shown && (
            <span className="flex min-w-0 items-center gap-2">
              /
              {centre ? (
                <button
                  type="button"
                  className="truncate hover:text-foreground"
                  onClick={() => navigate(mapPath(asked, null, show), { state: { up } })}
                >
                  {shownLabel(show, groups, name)}
                </button>
              ) : (
                <span className="truncate text-foreground">{shownLabel(show, groups, name)}</span>
              )}
            </span>
          )}
          {trail.length > CRUMBS && <span>/ …</span>}
          {trail.slice(-CRUMBS).map((id) => {
            const node = readNodeId(id)
            return node ? (
              <span key={id} className="flex min-w-0 items-center gap-2">
                /
                <button type="button" className="truncate font-mono hover:text-foreground" onClick={() => goTo(id)}>
                  {nodeText(node)}
                </button>
              </span>
            ) : null
          })}
          {centre && (
            <span className="flex min-w-0 items-center gap-2">
              / <span className="truncate font-mono text-foreground">{nodeText(centre)}</span>
            </span>
          )}
        </nav>
      )}

      {error && !ready ? (
        <div className="p-6">
          <EmptyState
            variant="no_results"
            title="Could not load the links"
            description={error}
            actionLabel="Reload"
            onAction={() => navigate(0)}
          />
        </div>
      ) : !ready ? null : centre ? (
        <AroundView key={centre.id} map={drawn} centre={centre} onCentre={goTo} />
      ) : grouped ? (
        <GroupsView key={connId ?? EVERYTHING} map={drawn} groups={drawnGroups} onShow={showOnly} />
      ) : visible.nodes.size > 0 ? (
        <LayersView
          key={[connId ?? EVERYTHING, ...show].join(' ')}
          map={visible}
          whole={drawn}
          onCentre={goTo}
          onShow={showOnly}
        />
      ) : busy.length > 0 ? (
        <div className="flex-1" />
      ) : (
        <div className="flex-1 p-6">
          {failed.length > 0 ? (
            <EmptyState
              variant="no_results"
              title={`Could not read foreign keys of ${failed.map(name).join(', ')}`}
              description={keyErrors[failed[0]]}
              actionLabel="Try again"
              onAction={() => failed.forEach((id) => void readKeys(id))}
            />
          ) : showLinks && showKeys ? (
            <EmptyState
              variant="no_results"
              title="Nothing is linked yet"
              description="The map draws foreign keys and saved links. To save a link, right-click a value in a message, a table or a key and choose Create link."
            />
          ) : (
            <EmptyState
              variant="no_results"
              title="Nothing left to draw"
              description="Foreign keys or links are switched off."
              actionLabel="Show all lines"
              onAction={() => {
                setShowLinks(true)
                setShowKeys(true)
              }}
            />
          )}
        </div>
      )}

      <footer className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-5 py-1.5 text-xs text-muted-foreground">
        {ready && !centre && grouped && (
          <span>
            {drawn.nodes.size} linked objects in {drawnGroups.length} groups. Click a group to open it, or a line to
            open both of its groups. Hold Shift and click or draw a frame to select several.{' '}
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={() => showOnly([ALL])}
            >
              Show all objects
            </button>
          </span>
        )}
        {ready && !centre && !grouped && visible.nodes.size > 0 && (
          <span>
            {visible.nodes.size < drawn.nodes.size && `${visible.nodes.size} of `}
            {drawn.nodes.size} linked objects, {lines} {lines === 1 ? 'line' : 'lines'}. Tables without links are not
            drawn.
          </span>
        )}
        {ready && centre && <span>Click an object to put it in the centre, a line to see its link.</span>}
        {busy.length > 0 && (
          <span className="flex items-center gap-1.5">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Reading foreign keys of {busy.map(name).join(', ')}
          </span>
        )}
        {(centre || visible.nodes.size > 0) &&
          failed.map((id) => (
            <span key={id} className="flex items-center gap-2 text-destructive">
              Could not read foreign keys of {name(id)}: {keyErrors[id]}
              <button
                type="button"
                className="shrink-0 text-foreground underline underline-offset-4"
                onClick={() => void readKeys(id)}
              >
                Try again
              </button>
            </span>
          ))}
        {centre && columnErrors[centre.id] && (
          <span className="flex items-center gap-2 text-destructive">
            Could not read the columns of {nodeText(centre)}: {columnErrors[centre.id]}
            <button
              type="button"
              className="shrink-0 text-foreground underline underline-offset-4"
              onClick={() => void readColumns(centre.id, centre.connId, centre.scope)}
            >
              Try again
            </button>
          </span>
        )}
      </footer>
    </div>
  )
}
