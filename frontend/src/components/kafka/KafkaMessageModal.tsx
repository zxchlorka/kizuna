import type { MouseEvent, ReactNode } from 'react'
import type { PinnedField } from '@/lib/links'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { KafkaMessageDetail } from '@/components/kafka/KafkaMessageDetail'
import type { KafkaMessageRow } from '@/stores/kafka'

interface KafkaMessageModalProps {
  message: KafkaMessageRow | null
  onClose: () => void
  onContextMenu?: (event: MouseEvent, field: PinnedField | null) => void
  /** Rendered inside the dialog, so a menu opened over it stays clickable. */
  children?: ReactNode
}

export function KafkaMessageModal({ message, onClose, onContextMenu, children }: KafkaMessageModalProps) {
  return (
    <Dialog
      open={message !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent className="max-w-4xl gap-2 p-0">
        {message && (
          <>
            <DialogHeader className="px-4 pt-4">
              <DialogTitle className="text-sm font-medium">
                Message · partition {message.partition} · offset {message.offset}
              </DialogTitle>
            </DialogHeader>
            {/* Remount the detail per message so the Raw/Formatted toggle resets. */}
            <KafkaMessageDetail key={`${message.partition}:${message.offset}`} message={message} tall onContextMenu={onContextMenu} />
          </>
        )}
        {children}
      </DialogContent>
    </Dialog>
  )
}
