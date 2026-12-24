import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchWithTimeout, throwOnApiError } from '@/lib/http'
import type { OpenObject } from '@/lib/linkTargets'
import type { ValueSearch } from '@/types/api'

export type ValueSearchState =
  | { status: 'idle' }
  | { status: 'running'; connId: string }
  | { status: 'failed'; connId: string; message: string }
  | { status: 'done'; connId: string; found: OpenObject[]; asked: number; truncated: boolean }

const IDLE: ValueSearchState = { status: 'idle' }

/**
 * Asks a database which indexed columns hold the value. Runs only on start().
 * The answer reads like open tabs, so it is offered the same way, and it stays
 * when another connection is chosen: a link may go to several.
 */
export function useValueSearch(value: string | null) {
  const [state, setState] = useState<ValueSearchState>(IDLE)
  const running = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    running.current?.abort()
    running.current = null
    setState(IDLE)
  }, [])
  useEffect(() => stop, [value, stop])

  const start = async (connId: string, name: string, onFound: (found: OpenObject[]) => void) => {
    if (value === null) return
    running.current?.abort()
    const control = new AbortController()
    running.current = control
    setState({ status: 'running', connId })
    try {
      const params = new URLSearchParams({ value, name })
      const res = await fetchWithTimeout(
        `/api/connections/${connId}/find-value?${params.toString()}`,
        undefined,
        Infinity,
        control.signal
      )
      await throwOnApiError(res)
      const { matches, asked, truncated } = (await res.json()) as ValueSearch
      if (control.signal.aborted) return
      const found = matches.map(({ object, column, is_pk }): OpenObject => ({
        connId,
        kind: 'postgres',
        object,
        columns: [{ name: column, is_pk }],
        rows: [{ [column]: value }],
      }))
      setState({ status: 'done', connId, found, asked, truncated })
      onFound(found)
    } catch (error) {
      if (!control.signal.aborted) setState({ status: 'failed', connId, message: (error as Error).message })
    }
  }

  return { state, start, stop }
}
