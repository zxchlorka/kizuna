import { useEffect, useMemo, useState } from 'react'
import { Download, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { JsonFieldPickerDialog } from '@/components/kafka/JsonFieldPickerDialog'
import { JsonFieldTree } from '@/components/kafka/JsonFieldTree'
import { KafkaConditionRows, emptyCondition } from '@/components/kafka/KafkaConditionRows'
import { localInputToRfc3339 } from '@/components/kafka/KafkaSeekControl'
import { DateTimeInput } from '@/components/ui/date-time-input'
import { apiFetch, throwOnApiError } from '@/lib/http'
import { buildSchemaTree } from '@/lib/jsonSchemaSample'
import { cn } from '@/lib/utils'
import { buildMessageFilters, kafkaFieldPreviewUrl } from '@/stores/kafka'
import type { FilterExpr } from '@/types/api'
import type { KafkaMatchCondition, KafkaMatchMode, KafkaMessageRow } from '@/stores/kafka'

// What the file covers. Times are local DateTimeInput values, '' when open-ended.
export interface ExportScope {
  partition: number | null
  from: string
  to: string
  conditions: KafkaMatchCondition[]
  mode: KafkaMatchMode
}

// exportFilters turns the dialog's scope into the filters the export takes. The
// file always runs oldest to newest, so From is a floor and To a ceiling, both
// inclusive.
export function exportFilters(scope: ExportScope): FilterExpr[] {
  const from = localInputToRfc3339(scope.from)
  const to = localInputToRfc3339(scope.to)
  return buildMessageFilters(scope.partition, { offset: '', timestamp: from, toTimestamp: to }, 'oldest', {
    conditions: scope.conditions,
    mode: scope.mode,
  })
}

// The preview waits for typing to settle before it reads the topic.
const PREVIEW_DELAY_MS = 400

// partial: the server stopped reading at its time budget, so the file can hold
// rows the preview did not reach.
type Preview =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready'; csv: string; partial: boolean }
  | { state: 'error'; message: string }

interface KafkaExportDialogProps {
  onOpenChange: (open: boolean) => void
  connId: string
  topic: string
  partitionCount: number
  // Seeds the dialog: the table's JSON columns and what the toolbar has applied.
  initialScope: ExportScope
  initialFields: string[]
  // Loaded messages, sampled for the field tree.
  messages: KafkaMessageRow[]
  // Registers the export with the progress panel and returns its download URL.
  startDownload: (fields: string[], filters: FilterExpr[]) => string
}

// The CSV export: the scope, the conditions, the fields as clicks in the tree,
// and the first rows of the file before it is downloaded. Mounted only while
// open, so every open starts from the tab's current state.
export function KafkaExportDialog({
  onOpenChange,
  connId,
  topic,
  partitionCount,
  initialScope,
  initialFields,
  messages,
  startDownload,
}: KafkaExportDialogProps) {
  const [scope, setScope] = useState<ExportScope>(initialScope)
  const [fields, setFields] = useState<string[]>(initialFields)
  const [pickerRow, setPickerRow] = useState<number | null>(null)
  const [preview, setPreview] = useState<Preview>({ state: 'idle' })

  const sample = useMemo(() => buildSchemaTree(messages), [messages])
  const filters = useMemo(() => exportFilters(scope), [scope])
  const filtersKey = JSON.stringify(filters)
  const backwards = scope.from !== '' && scope.to !== '' && scope.from > scope.to

  useEffect(() => {
    if (fields.length === 0 || backwards) {
      setPreview({ state: 'idle' })
      return
    }
    // Dropping the request cancels the read on the server, so a stale preview
    // never keeps scanning the topic.
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setPreview({ state: 'loading' })
      try {
        const res = await apiFetch(kafkaFieldPreviewUrl(connId, topic, fields, JSON.parse(filtersKey)), {
          signal: controller.signal,
        })
        await throwOnApiError(res)
        setPreview({
          state: 'ready',
          csv: await res.text(),
          partial: res.headers.get('X-Kizuna-Preview-Partial') === '1',
        })
      } catch (error) {
        if (controller.signal.aborted) return
        setPreview({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    }, PREVIEW_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [connId, topic, fields, filtersKey, backwards])

  const toggleField = (path: string) =>
    setFields((current) => (current.includes(path) ? current.filter((field) => field !== path) : [...current, path]))

  const addFields = (paths: string[]) =>
    setFields((current) => [...current, ...paths.filter((path) => !current.includes(path))])

  const download = () => {
    if (fields.length === 0 || backwards) return
    // A plain link: the browser streams the file to disk however large it is,
    // and a broken transfer is reported as a failed download. How far the
    // export has read shows in the panel bottom-left.
    const link = document.createElement('a')
    link.href = startDownload(fields, filters)
    link.download = ''
    document.body.appendChild(link)
    link.click()
    link.remove()
    onOpenChange(false)
  }

  const csvLines = preview.state === 'ready' ? preview.csv.replace(/\n$/, '').split('\n') : []
  const rowCount = Math.max(csvLines.length - 1, 0)

  return (
    <>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="flex h-[min(92vh,60rem)] max-w-6xl flex-col gap-4 overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle className="text-sm">Export to CSV</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              One column per field, oldest message first. Messages with none of the fields are skipped.
            </DialogDescription>
          </DialogHeader>

          <div className="flex shrink-0 flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Partition
              <Select
                value={scope.partition === null ? 'all' : String(scope.partition)}
                onValueChange={(value) =>
                  setScope((s) => ({
                    ...s,
                    partition: value === 'all' ? null : Number(value),
                  }))
                }
              >
                <SelectTrigger className="h-8 w-36 font-mono text-xs" aria-label="Partition">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="font-mono text-xs">
                    All
                  </SelectItem>
                  {Array.from({ length: partitionCount }, (_, id) => (
                    <SelectItem key={id} value={String(id)} className="font-mono text-xs">
                      {id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <TimeInput label="From" value={scope.from} onChange={(from) => setScope((s) => ({ ...s, from }))} />
            <TimeInput label="To" value={scope.to} onChange={(to) => setScope((s) => ({ ...s, to }))} />
            <p className={cn('pb-2 font-mono text-[11px]', backwards ? 'text-destructive' : 'text-muted-foreground')}>
              {backwards
                ? 'From is after To: nothing to export.'
                : scope.from === '' && scope.to === ''
                  ? 'Whole topic, as of now.'
                  : 'Both ends included.'}
            </p>
          </div>

          <KafkaConditionRows
            conditions={scope.conditions}
            mode={scope.mode}
            onConditionsChange={(conditions) => setScope((s) => ({ ...s, conditions }))}
            onPickField={setPickerRow}
            listClassName="max-h-[18vh] shrink-0"
          />

          {/* The only part that grows. Each side scrolls inside itself, so no
              number of columns pushes the footer off the dialog. */}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto border-t border-border pt-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
            <section aria-label="Fields" className="flex min-h-[20rem] min-w-0 flex-col gap-2 lg:min-h-0">
              <p className="shrink-0 text-xs text-muted-foreground">
                Click a field to add it as a column, click again to drop it. On an object or array,{' '}
                <span className="font-mono text-foreground/80">{'{}'} whole</span> takes all of it as one JSON column.
              </p>
              <JsonFieldTree
                sample={sample}
                isSelected={(path) => fields.includes(path)}
                onSelect={(node) => toggleField(node.path)}
                onSelectBranch={(node) => toggleField(node.path)}
                onSelectAll={addFields}
                className="min-h-0 flex-1"
                listClassName="min-h-0 flex-1"
              />
            </section>

            <section aria-label="Columns and preview" className="flex min-h-[20rem] min-w-0 flex-col gap-2 lg:min-h-0">
              <div className="flex h-5 shrink-0 items-center justify-between text-xs text-muted-foreground">
                <span>
                  {fields.length === 0
                    ? 'No columns yet'
                    : `${fields.length} ${fields.length === 1 ? 'column' : 'columns'}`}
                </span>
                {fields.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFields([])}
                    className="rounded-sm px-1 outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    Clear all
                  </button>
                )}
              </div>
              {fields.length > 0 && (
                <div className="max-h-[7.5rem] shrink-0 overflow-y-auto rounded-sm border border-border bg-background/40 p-1.5">
                  <ol className="flex flex-wrap gap-1">
                    {fields.map((field, index) => (
                      <li
                        key={field}
                        className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-sm bg-muted/60 pl-1.5 pr-0.5 font-mono text-[11px] text-foreground"
                      >
                        <span className="tabular-nums text-muted-foreground">{index + 1}</span>
                        <span className="truncate" title={field}>
                          {field}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleField(field)}
                          className="shrink-0 rounded-sm p-0.5 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                          aria-label={`Remove column ${field}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="relative min-h-[6rem] flex-1 overflow-auto rounded-sm border border-border bg-background/40">
                {preview.state === 'ready' && rowCount > 0 && (
                  <pre className="p-3 font-mono text-xs leading-6">
                    <span className="block whitespace-pre text-amber-400">{csvLines[0]}</span>
                    {csvLines.slice(1).map((line, index) => (
                      <span key={index} className="block whitespace-pre">
                        {line}
                      </span>
                    ))}
                  </pre>
                )}
                {preview.state === 'ready' && rowCount === 0 && (
                  <p className="p-3 text-xs text-muted-foreground">
                    {preview.partial
                      ? 'No row found in the first seconds of reading. The download reads the whole range.'
                      : 'No message in this range has any of these fields.'}
                  </p>
                )}
                {preview.state === 'loading' && (
                  <p className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Reading the first messages…
                  </p>
                )}
                {preview.state === 'error' && (
                  <p className="p-3 font-mono text-xs text-destructive">{preview.message}</p>
                )}
                {preview.state === 'idle' && (
                  <p className="p-3 text-xs text-muted-foreground">
                    {backwards ? 'Fix the time range to see the file.' : 'Add a column to see the start of the file.'}
                  </p>
                )}
              </div>
              <p className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {preview.state === 'ready' && rowCount > 0
                  ? `The first ${rowCount} ${rowCount === 1 ? 'row' : 'rows'} of the file, exactly as written${preview.partial ? ', as many as a few seconds of reading found' : ''}.`
                  : 'The preview shows up to 5 rows. Downloading does not wait for it.'}
              </p>
            </section>
          </div>

          <DialogFooter className="shrink-0">
            <Button type="button" size="sm" variant="ghost" className="text-xs" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="gap-1.5 bg-amber-500 text-xs text-neutral-950 hover:bg-amber-400"
              disabled={fields.length === 0 || backwards}
              onClick={download}
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <JsonFieldPickerDialog
        open={pickerRow !== null}
        onOpenChange={(next) => {
          if (!next) setPickerRow(null)
        }}
        messages={messages}
        onUseField={(path) => {
          if (pickerRow === null) return
          setScope((s) => {
            const rows = s.conditions.length > 0 ? s.conditions : [emptyCondition]
            return {
              ...s,
              conditions: rows.map((row, at) => (at === pickerRow ? { ...row, field: path } : row)),
            }
          })
        }}
      />
    </>
  )
}

function TimeInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    // A div, not a label: a label forwards clicks on the open calendar to the
    // text field.
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <span className="flex items-center gap-1">
        <DateTimeInput value={value} onChange={onChange} ariaLabel={label} />
        {value !== '' && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0 text-muted-foreground"
            onClick={() => onChange('')}
            aria-label={`Clear ${label}`}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </span>
    </div>
  )
}
