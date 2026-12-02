import { create } from 'zustand'
import { fetchWithTimeout, throwOnApiError } from '@/lib/http'
import { useConnectionStore } from '@/stores/connections'
import { useFoldersStore } from '@/stores/folders'
import { useLinksStore } from '@/stores/links'
import type { ConnectionType, RedisFlavor } from '@/types/api'

// A deleted connection the server keeps for 30 days. Its settings stay on the
// server until it is restored.
export interface TrashEntry {
  id: string
  name: string
  type: ConnectionType
  flavor?: RedisFlavor
  tags?: string[]
  links: number
  deleted_at: string
  purge_at: string
}

interface TrashStore {
  items: TrashEntry[]
  fetch: () => Promise<void>
  restore: (id: string) => Promise<void>
  purge: (id: string) => Promise<void>
}

export const useTrashStore = create<TrashStore>((set, get) => ({
  items: [],

  fetch: async () => {
    const res = await fetchWithTimeout('/api/trash')
    await throwOnApiError(res)
    set({ items: ((await res.json()) as TrashEntry[]) ?? [] })
  },

  // The restored connection brings its links and folder back, so every store
  // that shows them reloads.
  restore: async (id) => {
    const res = await fetchWithTimeout(`/api/trash/${encodeURIComponent(id)}/restore`, { method: 'POST' })
    await throwOnApiError(res)
    set({ items: get().items.filter((item) => item.id !== id) })
    await Promise.all([
      useConnectionStore.getState().fetch(),
      useLinksStore.getState().fetch(),
      useFoldersStore.getState().fetch(),
    ])
  },

  purge: async (id) => {
    const res = await fetchWithTimeout(`/api/trash/${encodeURIComponent(id)}`, { method: 'DELETE' })
    await throwOnApiError(res)
    set({ items: get().items.filter((item) => item.id !== id) })
  },
}))
