import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchWithTimeout, throwOnApiError } from '@/lib/http'
import { findKeys, type KeySearchResult, type KeySubject } from '@/lib/keyRules'
import { useLinksStore } from '@/stores/links'
import { useWorkspaceStore } from '@/stores/workspace'

export type KeySearchState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'failed'; message: string }
  | ({ status: 'done'; knownKeys: number } & KeySearchResult)

const IDLE: KeySearchState = { status: 'idle' }

/**
 * Looks for the key an id is stored under by asking Redis for the likely names,
 * one key at a time. The names come from the keys already
 * loaded in the tree; when there are none, the first page is loaded, as opening
 * the connection does. Runs only on start(); a new target or value drops it.
 */
export function useKeySearch(connId: string, separator: string, subject: KeySubject | null, subjects: KeySubject[]) {
  const [state, setState] = useState<KeySearchState>(IDLE)
  const running = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    running.current?.abort()
    running.current = null
    setState(IDLE)
  }, [])
  useEffect(() => stop, [connId, subject?.path, subject?.value, stop])

  const start = async (pattern: string, kind: string | undefined, onFound: (result: KeySearchResult) => void) => {
    if (!subject) return
    running.current?.abort()
    const control = new AbortController()
    running.current = control
    setState({ status: 'running' })

    const loadedKeys = () =>
      Object.entries(useWorkspaceStore.getState().treeItems).flatMap(([treeKey, items]) =>
        treeKey.split('::', 1)[0] === connId
          ? items.flatMap((item) => (item.type.startsWith('redis_') ? [item.path ?? item.name] : []))
          : []
      )
    if (loadedKeys().length === 0) await useWorkspaceStore.getState().fetchTree(connId)
    if (control.signal.aborted) return
    const keys = loadedKeys()
    // What the user began to write names the keys even when none of them is loaded.
    const start = pattern.includes(separator) ? pattern.split(separator, 1)[0] : ''
    const typed = /[{}*]/.test(start) ? '' : start
    const patterns = useLinksStore
      .getState()
      .links.flatMap((link) => [
        ...(link.target_conn_id === connId && link.target_kind === 'redis' ? [link.key_pattern ?? ''] : []),
        ...(link.source_conn_id === connId && link.source_kind === 'redis' ? [link.source_scope] : []),
      ])
    const exists = async (key: string) => {
      const res = await fetchWithTimeout(
        `/api/connections/${connId}/objects/${encodeURIComponent(key)}/schema`,
        undefined,
        Infinity,
        control.signal
      )
      if (res.status === 404) return false
      await throwOnApiError(res)
      return true
    }
    try {
      const result = await findKeys({ subject, subjects, kind, keys, patterns, separator, typed, exists })
      if (control.signal.aborted) return
      setState({ status: 'done', knownKeys: keys.length, ...result })
      onFound(result)
    } catch (error) {
      if (!control.signal.aborted) setState({ status: 'failed', message: (error as Error).message })
    }
  }

  return { state, start, stop }
}
