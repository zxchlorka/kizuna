import { useEffect, useState } from 'react'
import { fetchWithTimeout, throwOnApiError } from '@/lib/http'
import type { LinkKind } from '@/types/api'

interface ObjectItem {
  name: string
  type: string
  schema?: string
}

// How many Postgres schemas are listed for table suggestions. Each costs a
// request; a server with more schemas still accepts a typed name.
const SCHEMA_CAP = 30

async function listObjects(connId: string, path: string): Promise<ObjectItem[]> {
  const res = await fetchWithTimeout(`/api/connections/${connId}/objects?path=${encodeURIComponent(path)}`)
  await throwOnApiError(res)
  return ((await res.json()) as ObjectItem[] | null) ?? []
}

function tableName(item: ObjectItem): string {
  return item.name.includes('.') || !item.schema ? item.name : `${item.schema}.${item.name}`
}

/**
 * Names to offer in the create-link dialog: topics of a Kafka target, tables
 * of a Postgres target and the columns of the chosen table. Suggestions only:
 * a failed request leaves the list empty and the field still takes any text.
 */
export function useTargetSuggestions(connId: string, kind: LinkKind | null, table: string) {
  const [objects, setObjects] = useState<string[]>([])
  const [columns, setColumns] = useState<{ name: string; is_pk?: boolean }[]>([])

  useEffect(() => {
    setObjects([])
    if (!connId || (kind !== 'kafka' && kind !== 'postgres')) return
    let cancelled = false
    void (async () => {
      try {
        const root = await listObjects(connId, '')
        if (kind === 'kafka') {
          if (!cancelled) setObjects(root.filter((item) => item.type === 'kafka_topic').map((item) => item.name))
          return
        }
        const schemas = root.slice(0, SCHEMA_CAP)
        const nested = await Promise.all(schemas.map((schema) => listObjects(connId, schema.name).catch(() => [])))
        const tables = nested.flat().filter((item) => item.type === 'table' || item.type === 'view')
        if (!cancelled) setObjects(tables.map(tableName))
      } catch {
        // Suggestions are optional.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [connId, kind])

  useEffect(() => {
    setColumns([])
    if (!connId || kind !== 'postgres' || !table.trim()) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await fetchWithTimeout(`/api/connections/${connId}/objects/${encodeURIComponent(table.trim())}/schema`)
          await throwOnApiError(res)
          const schema = (await res.json()) as { columns?: { name: string; is_pk?: boolean }[] }
          if (!cancelled) setColumns(schema.columns ?? [])
        } catch {
          // A table that does not exist yet simply has no suggestions.
        }
      })()
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [connId, kind, table])

  return { objects, columns }
}
