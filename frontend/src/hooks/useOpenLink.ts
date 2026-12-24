import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useWorkspaceStore, type KafkaEventRef } from '@/stores/workspace'
import { useDataStore } from '@/stores/data'
import { useKafkaStore } from '@/stores/kafka'
import { useToastStore } from '@/stores/toast'
import { buildRedisKey } from '@/lib/links'
import type { LinkRecord } from '@/types/api'

export type { KafkaEventRef }

// One end of a link, resolved to the four things navigation actually needs.
// The two ends store these under different field names, which is the only way
// "open the target" and "open the source" ever differed.
interface LinkEndpoint {
  connId: string
  kind: string
  // redis: the key pattern to substitute the value into.
  // postgres: the table. kafka: the topic.
  scope: string
  // postgres: the column to filter on. kafka: the json-path to search.
  field: string
}

function targetEndpoint(link: LinkRecord): LinkEndpoint {
  const base = { connId: link.target_conn_id, kind: link.target_kind }
  switch (link.target_kind) {
    case 'redis':
      // A key that depends on a field comes ready: nothing is left to fill around it.
      return { ...base, scope: link.key_field ? '*' : (link.key_pattern ?? ''), field: link.target_field ?? '' }
    case 'postgres':
      return { ...base, scope: link.table ?? '', field: link.column ?? '' }
    default:
      return { ...base, scope: link.target_topic ?? '', field: link.target_field ?? '' }
  }
}

function sourceEndpoint(link: LinkRecord): LinkEndpoint {
  return {
    connId: link.source_conn_id,
    kind: link.source_kind,
    scope: link.source_scope,
    field: link.source_field ?? '',
  }
}

/** Opens one place, narrowed to a value, as a normal tab. */
export function useOpenPlace() {
  const navigate = useNavigate()
  const openTab = useWorkspaceStore((state) => state.openTab)
  const openTabWithFilter = useWorkspaceStore((state) => state.openTabWithFilter)
  const openConnection = useWorkspaceStore((state) => state.openConnection)
  const setActiveTabOrigin = useWorkspaceStore((state) => state.setActiveTabOrigin)
  const resolveObjectType = useDataStore((state) => state.resolveObjectType)
  const searchWholeTopic = useKafkaStore((state) => state.searchWholeTopic)
  const pushToast = useToastStore((state) => state.push)

  return useCallback(
    // origin: the message the link was followed from, so its tab can lead back.
    (end: LinkEndpoint, value: string, origin?: KafkaEventRef) => {
      const go = () => {
        setActiveTabOrigin(origin)
        openConnection(end.connId)
        navigate(`/connections/${end.connId}`)
      }

      if (end.kind === 'redis') {
        const key = buildRedisKey(end.scope, value)
        // The key's Redis type decides which view opens, and only the server
        // knows it — so navigation waits for that lookup and reports a miss
        // instead of opening a tab onto a key that is not there.
        void resolveObjectType(end.connId, key)
          .then((objectType) => {
            openTab(end.connId, key, objectType)
            go()
          })
          .catch(() => {
            pushToast({ tone: 'error', title: 'Not found', message: `Key ${key} not found` })
          })
        return
      }

      if (end.kind === 'postgres') {
        openTabWithFilter(end.connId, end.scope, { column: end.field, op: 'eq', value }, 'table')
        go()
        return
      }

      openTab(end.connId, end.scope, 'kafka_topic')
      go()
      void searchWholeTopic(end.connId, end.scope, `${end.connId}:kafka_topic:${end.scope}`, [
        { field: end.field, value, op: 'eq' },
      ])
    },
    [navigate, openTab, openTabWithFilter, openConnection, setActiveTabOrigin, resolveObjectType, searchWholeTopic, pushToast]
  )
}

function useOpenLinkEnd(resolve: (link: LinkRecord) => LinkEndpoint) {
  const openPlace = useOpenPlace()
  return useCallback(
    (link: LinkRecord, value: string, origin?: KafkaEventRef) => openPlace(resolve(link), value, origin),
    [resolve, openPlace]
  )
}

/** Navigates to a link's TARGET for a value read from its source. */
export function useOpenLinkTarget() {
  return useOpenLinkEnd(targetEndpoint)
}

/**
 * Navigates to a link's SOURCE for a value extracted from its target — the
 * reverse direction. Redis sources that extract from the value
 * (value_field/string_value) are unreachable this way; callers filter them out
 * via canReverse, so only key_capture redis sources reach the redis branch.
 */
export function useOpenLinkSource() {
  return useOpenLinkEnd(sourceEndpoint)
}

/** Goes back to one message: its row opens, with the search and pages the topic had. */
export function useOpenKafkaEvent() {
  const navigate = useNavigate()
  const openTab = useWorkspaceStore((state) => state.openTab)
  const openConnection = useWorkspaceStore((state) => state.openConnection)
  const revealMessage = useKafkaStore((state) => state.revealMessage)

  return useCallback(
    ({ connId, topic, partition, offset }: KafkaEventRef) => {
      // Before the tab shows: its first load must know there is a row to keep.
      void revealMessage(connId, topic, `${connId}:kafka_topic:${topic}`, { partition, offset })
      openTab(connId, topic, 'kafka_topic')
      // A link inside one topic leaves the way back on that same tab: used once.
      const { tabs, activeTabId, setActiveTabOrigin } = useWorkspaceStore.getState()
      const opened = tabs.find((tab) => tab.id === activeTabId)
      if (opened?.kind === 'object' && opened.origin?.connId === connId && opened.origin.topic === topic) {
        setActiveTabOrigin(undefined)
      }
      openConnection(connId)
      navigate(`/connections/${connId}`)
    },
    [navigate, openTab, openConnection, revealMessage]
  )
}
