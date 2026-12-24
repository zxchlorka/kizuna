import { useMemo } from 'react'
import { findTargetMatches, type OpenObject, type TargetMatch } from '@/lib/linkTargets'
import { redisKeyMatchesPattern } from '@/lib/links'
import { useDataStore } from '@/stores/data'
import { useKafkaStore } from '@/stores/kafka'
import { useWorkspaceStore } from '@/stores/workspace'
import type { LinkKind } from '@/types/api'

const NONE: OpenObject[] = []

interface LinkSource {
  connId: string
  kind: LinkKind
  scope: string
}

/**
 * Where the source value already shows: in the open tabs and among the Redis
 * keys loaded in the tree. Reads the stores once per value: the dialog is
 * modal, so what is behind it does not change. asked is what a database
 * answered when the user searched it.
 */
export function useTargetMatches(
  value: string | null,
  entity: string,
  source: LinkSource,
  asked: OpenObject[] = NONE
): TargetMatch[] {
  const { connId, kind, scope } = source
  return useMemo(() => {
    if (value === null) return []
    const data = useDataStore.getState().tabs
    const topics = useKafkaStore.getState().tabs

    const { tabs, treeItems } = useWorkspaceStore.getState()

    const isSource = (targetConnId: string, object: string) =>
      targetConnId === connId && (kind === 'redis' ? redisKeyMatchesPattern(scope, object) : scope === object)
    // A key with braces would read as a {path} template when a message fills it.
    const redisKey = (targetConnId: string, object: string): OpenObject[] =>
      isSource(targetConnId, object) || (kind === 'kafka' && /[{}]/.test(object))
        ? []
        : [{ connId: targetConnId, kind: 'redis', object }]

    const open = tabs.flatMap((tab): OpenObject[] => {
      if (tab.kind !== 'object') return []
      const { object, objectType } = tab
      if (objectType.startsWith('redis_')) return redisKey(tab.connId, object)
      if (isSource(tab.connId, object)) return []
      if (objectType === 'table' || objectType === 'view') {
        const { columns, rows } = data[tab.id] ?? {}
        return [{ connId: tab.connId, kind: 'postgres', object, columns, rows }]
      }
      if (objectType === 'kafka_topic') {
        return [{ connId: tab.connId, kind: 'kafka', object, messages: topics[tab.id]?.messages }]
      }
      return []
    })
    const loadedKeys = Object.entries(treeItems).flatMap(([treeKey, items]) =>
      items.flatMap((item) => {
        const key = item.path ?? item.name
        // The tree may hold many thousands of keys, so the cheap test goes first.
        return item.type.startsWith('redis_') && key.includes(value) ? redisKey(treeKey.split('::', 1)[0], key) : []
      })
    )
    const answered = asked.filter((item) => !isSource(item.connId, item.object))
    // A user who asked wants the whole answer, not the best few.
    const limit = answered.length > 0 ? Infinity : undefined
    return findTargetMatches(value, entity, [...open, ...loadedKeys, ...answered], limit)
  }, [value, entity, connId, kind, scope, asked])
}
