import { create } from 'zustand'
import { apiFetch, throwOnApiError } from '@/lib/http'
import type { ColumnMeta, ForeignKey, Schema } from '@/types/api'

interface LinkMapStore {
  /** Foreign keys by connection. What was read stays on screen while it is read again. */
  keys: Record<string, ForeignKey[]>
  keyErrors: Record<string, string>
  reading: string[]
  /** Columns of the tables that stood in the centre, by node id. */
  columns: Record<string, ColumnMeta[]>
  columnErrors: Record<string, string>
  /** The map as it was left, so its tab leads back to the same place. */
  path: string | null
  setPath: (path: string | null) => void
  readKeys: (connId: string) => Promise<void>
  readColumns: (nodeId: string, connId: string, table: string) => Promise<void>
}

const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([item]) => item !== key))
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const useLinkMapStore = create<LinkMapStore>((set, get) => ({
  keys: {},
  keyErrors: {},
  reading: [],
  columns: {},
  columnErrors: {},
  path: null,

  setPath: (path) => set({ path }),

  readKeys: async (connId) => {
    if (get().reading.includes(connId)) return
    set((state) => ({ reading: [...state.reading, connId], keyErrors: without(state.keyErrors, connId) }))
    try {
      const res = await apiFetch(`/api/connections/${connId}/foreign-keys`)
      await throwOnApiError(res)
      const keys = (await res.json()) as ForeignKey[]
      set((state) => ({ keys: { ...state.keys, [connId]: keys } }))
    } catch (error) {
      set((state) => ({ keyErrors: { ...state.keyErrors, [connId]: message(error) } }))
    } finally {
      set((state) => ({ reading: state.reading.filter((id) => id !== connId) }))
    }
  },

  readColumns: async (nodeId, connId, table) => {
    set((state) => ({ columnErrors: without(state.columnErrors, nodeId) }))
    try {
      const res = await apiFetch(`/api/connections/${connId}/objects/${encodeURIComponent(table)}/schema`)
      await throwOnApiError(res)
      const { columns } = (await res.json()) as Schema
      set((state) => ({ columns: { ...state.columns, [nodeId]: columns ?? [] } }))
    } catch (error) {
      set((state) => ({ columnErrors: { ...state.columnErrors, [nodeId]: message(error) } }))
    }
  },
}))
