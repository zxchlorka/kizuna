import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { KafkaConditionRows } from '@/components/kafka/KafkaConditionRows'
import type { KafkaMatchCondition, KafkaMatchMode } from '@/stores/kafka'

interface KafkaFilterDialogProps {
  open: boolean
  conditions: KafkaMatchCondition[]
  // The fallback joiner for rows saved before per-row joiners existed. No longer
  // shown as a control: a single mode cannot describe a list that mixes them.
  mode: KafkaMatchMode
  onOpenChange: (open: boolean) => void
  onConditionsChange: (conditions: KafkaMatchCondition[]) => void
  // Opens the sampled-message field picker for one row.
  onPickField: (index: number) => void
}

export function KafkaFilterDialog({
  open,
  conditions,
  mode,
  onOpenChange,
  onConditionsChange,
  onPickField,
}: KafkaFilterDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-sm">Message filters</DialogTitle>
          {/* One line. The two rules worth knowing — joiner precedence and how
              [] fans out — are shown where they apply instead of up here: a
              single-condition filter, which is most of them, needs neither and
              was reading three paragraphs to learn that. */}
          <DialogDescription className="font-mono text-xs">
            Tests the record key, a header, or a JSON path in the value.
          </DialogDescription>
        </DialogHeader>

        <KafkaConditionRows
          conditions={conditions}
          mode={mode}
          onConditionsChange={onConditionsChange}
          onPickField={onPickField}
          footer={
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-8 text-xs"
              onClick={() => onOpenChange(false)}
            >
              Done
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  )
}
