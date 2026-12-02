import { useConnectionStore } from '@/stores/connections'
import { useLinksStore } from '@/stores/links'
import { useToastStore } from '@/stores/toast'
import { useTrashStore } from '@/stores/trash'
import { useWorkspaceStore } from '@/stores/workspace'

/**
 * Deletes a connection and forgets everything that referenced it.
 *
 * The backend removes the connection and cascades its cross-source links in one
 * config mutation; this mirrors that locally so the UI does not need a reload:
 * links disappear from Settings immediately, and no tab is left holding the dead
 * connection id (which used to surface as `connection "..." not found` 404s).
 *
 * Orchestrated here rather than inside a store on purpose: workspace.ts already
 * imports connections.ts, so putting this in either store would create a cyclic
 * import between them.
 *
 * Local cleanup runs only after the API confirms the delete — a failed request
 * must leave the workspace exactly as it was.
 */
export async function deleteConnectionEverywhere(id: string): Promise<void> {
  const name = useConnectionStore.getState().connections.find((conn) => conn.id === id)?.name ?? 'The connection'
  await useConnectionStore.getState().remove(id)
  useLinksStore.getState().removeForConnection(id)
  useWorkspaceStore.getState().purgeConnection(id)

  // The server keeps it for 30 days; Undo is the shortest way back.
  void useTrashStore.getState().fetch().catch(() => {})
  useToastStore.getState().push({
    tone: 'info',
    title: `Deleted ${name}`,
    message: 'Restore it from Recently deleted within 30 days.',
    action: { label: 'Undo', onClick: () => void restoreConnection(id, name) },
  })
}

export async function restoreConnection(id: string, name: string): Promise<void> {
  try {
    await useTrashStore.getState().restore(id)
    useToastStore.getState().push({ tone: 'success', title: `Restored ${name}` })
  } catch (error) {
    useToastStore.getState().push({ tone: 'error', title: 'Restore failed', message: (error as Error).message })
  }
}
