import { Fragment, useEffect, useMemo, useState } from 'react'
import { ListTree } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { JsonFieldTree } from '@/components/kafka/JsonFieldTree'
import { buildSchemaTree, type SampleRow, type SchemaNode } from '@/lib/jsonSchemaSample'
import { cn } from '@/lib/utils'

interface JsonFieldPickerDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Already-loaded page rows; the picker samples these and never triggers a fetch.
  messages: readonly SampleRow[]
  // Called with the canonical path when the user confirms with "Use field".
  onUseField: (path: string) => void
}

export function JsonFieldPickerDialog({ open, onOpenChange, messages, onUseField }: JsonFieldPickerDialogProps) {
  const sample = useMemo(() => buildSchemaTree(messages), [messages])
  const { sampleCount, truncated } = sample
  // The node, not just its path: the footer reads its parsed segments to show
  // how the path is built, which is what teaches the grammar.
  const [selected, setSelected] = useState<SchemaNode | null>(null)
  const selectedPath = selected?.path ?? null

  useEffect(() => {
    if (open) setSelected(null)
  }, [open])

  const isEmpty = sampleCount === 0

  const useSelected = () => {
    if (!selectedPath) return
    onUseField(selectedPath)
    onOpenChange(false)
  }

  // Double-click uses the row it landed on rather than whatever was selected
  // before it: the click that opens the second half of a double-click has
  // already selected this node, but reading selectedPath here would race that
  // state update.
  const confirmNode = (node: SchemaNode) => {
    setSelected(node)
    onUseField(node.path)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* min-w-0 is load-bearing, not cosmetic: DialogContent is a grid, and a
          grid item defaults to min-width:auto. A single unbreakable sampled
          value (a percent-encoded query string, a user agent) then sets the
          item's min-content width and pushes the row out from under the
          dialog's max-width, which is what made values run beneath the
          presence column. */}
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListTree className="h-4 w-4 text-muted-foreground" />
            Choose a field
          </DialogTitle>
          <DialogDescription>
            {isEmpty
              ? 'Pick a field from the sampled JSON messages.'
              : `Sampled ${sampleCount} JSON ${sampleCount === 1 ? 'message' : 'messages'}${
                  truncated ? ' · large payload, tree truncated' : ''
                }`}
          </DialogDescription>
        </DialogHeader>

        {/* Mounted with the dialog, so it opens at the top level every time. */}
        <JsonFieldTree sample={sample} isSelected={(path) => path === selectedPath} onSelect={setSelected} onConfirm={confirmNode} />

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          {/* The path broken into its steps. This is what the picker is FOR, so
              it gets the one piece of colour down here, and it demonstrates the
              grammar — the cyan [ ] step for array fan-out, the orange leaf —
              in place of a sentence explaining it. */}
          <div className="min-w-0 flex-1">
            {selected ? (
              <span className="flex min-w-0 flex-wrap items-center font-mono text-xs" title={selected.path}>
                {selected.segments.map((segment, index) => {
                  const last = index === selected.segments.length - 1
                  return (
                    <Fragment key={`${segment.type}-${index}`}>
                      {index > 0 && segment.type === 'key' && <span className="text-muted-foreground/50">.</span>}
                      {segment.type === 'index' ? (
                        <span className="text-cyan-600 dark:text-cyan-400">[ ]</span>
                      ) : (
                        <span className={last ? 'text-foreground' : 'text-muted-foreground'}>{segment.key}</span>
                      )}
                    </Fragment>
                  )
                })}
              </span>
            ) : (
              <span className="font-mono text-[11px] text-muted-foreground">
                Pick a scalar field. Array items fold into one{' '}
                <span className="text-cyan-600 dark:text-cyan-400">[ ]</span> step.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className={cn('bg-amber-500 text-neutral-950 hover:bg-amber-400', !selectedPath && 'pointer-events-none opacity-50')}
              disabled={!selectedPath}
              onClick={useSelected}
            >
              Use field
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
