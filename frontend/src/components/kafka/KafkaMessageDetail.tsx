import { useMemo, useState, type MouseEvent } from 'react'
import { Copy, Download, Maximize2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LinkedValue, type MenuPoint } from '@/components/links/LinkedValue'
import { KafkaFormatBadge } from '@/components/kafka/KafkaFormatBadge'
import { ControlBytesText } from '@/components/kafka/ControlBytesText'
import { clipboardFailureMessage, writeClipboardText } from '@/lib/clipboard'
import { formatJson } from '@/lib/json'
import { jsonSpans, type JsonSpan } from '@/lib/jsonSpans'
import type { PinnedField } from '@/lib/links'
import { isJsonFormat } from '@/lib/kafkaColumns'
import { downloadTextFile, timestampForFilename } from '@/lib/tableExport'
import { useToastStore } from '@/stores/toast'
import type { KafkaMessageRow } from '@/stores/kafka'

/**
 * A message as a file: the envelope that makes it findable again — partition,
 * offset, timestamp, key, headers — with the payload embedded underneath.
 *
 * The payload is spliced in as text rather than parsed and re-serialized. A
 * JSON.parse round trip would round every integer past 2^53, so the saved file
 * would carry ids that never existed — the exact thing the viewer stopped doing.
 */
export function messageEnvelope(message: KafkaMessageRow, indent = ''): string {
  const head = JSON.stringify(
    {
      partition: message.partition,
      offset: message.offset,
      timestamp: message.timestamp,
      key: message.key,
      headers: message.headers ?? {},
      format: message.format,
    },
    null,
    2
  )
  const value = isJsonFormat(message.format) ? (formatJson(message.value) ?? JSON.stringify(message.value)) : JSON.stringify(message.value)
  // head ends in "\n}"; drop it, append the value, close the object again.
  const text = `${head.slice(0, -2)},\n  "value": ${value.split('\n').join('\n  ')}\n}`
  return indent === '' ? text : text.split('\n').join(`\n${indent}`)
}

function prettyValue(value: string, format: string, pretty: boolean): string {
  if (!pretty || !isJsonFormat(format)) {
    return value
  }
  return formatJson(value) ?? value
}

interface KafkaMessageDetailProps {
  message: KafkaMessageRow
  /** Present in the inline row expansion: opens the same message in a modal. */
  onExpand?: () => void
  /** Modal variant: give the value pane most of the viewport height. */
  tall?: boolean
  /**
   * Right-click anywhere in the message. `field` is set when the click hit a
   * key or a scalar value of formatted JSON, and null elsewhere.
   */
  onContextMenu?: (event: MouseEvent, field: PinnedField | null) => void
  /** Fields that saved links start from, with where they lead. */
  linked?: Map<string, string>
  onFollow?: (field: PinnedField, at: MenuPoint) => void
}

// The field under the pointer: the nearest span tagged with a path. A key
// span carries its value only when that value is a scalar, so a click on the
// name of an object does not count as a field.
function fieldAt(target: EventTarget | null): PinnedField | null {
  const span = target instanceof Element ? target.closest<HTMLElement>('[data-path]') : null
  const path = span?.dataset.path
  const value = span?.dataset.value
  if (path === undefined || value === undefined) return null
  return { path, value, at: span?.dataset.at ? (JSON.parse(span.dataset.at) as number[]) : undefined }
}

function JsonFields({ text, linked, onFollow }: Pick<KafkaMessageDetailProps, 'linked' | 'onFollow'> & { text: string }) {
  const spans = useMemo(() => {
    const all = jsonSpans(text)
    // A key's value is the next tagged span when that span is the value of the
    // same path; for an object or array the next tagged span is a deeper key.
    // One pass from the end, so a large message stays linear.
    let next: JsonSpan | undefined
    for (let index = all.length - 1; index >= 0; index--) {
      const span = all[index]
      if (span.path === undefined) continue
      if (span.role === 'key' && next?.role === 'value' && next.path === span.path) {
        all[index] = { ...span, value: next.value }
      }
      next = span
    }
    return all
  }, [text])
  return (
    <>
      {spans.map((span, index) => {
        const { path, value, at: element } = span
        if (path === undefined || value === undefined) return span.text
        const hint = span.role === 'value' ? linked?.get(path) : undefined
        return (
          <span
            key={index}
            data-path={path}
            data-value={value}
            data-at={element && JSON.stringify(element)}
            className="rounded-sm hover:bg-primary/15"
          >
            {hint && onFollow ? (
              <LinkedValue hint={hint} onFollow={(at) => onFollow({ path, value, at: element }, at)}>
                {span.text}
              </LinkedValue>
            ) : (
              span.text
            )}
          </span>
        )
      })}
    </>
  )
}

export function KafkaMessageDetail({ message, onExpand, tall, onContextMenu, linked, onFollow }: KafkaMessageDetailProps) {
  const [pretty, setPretty] = useState(true)
  const pushToast = useToastStore((state) => state.push)

  const copyToClipboard = async (payload: string, what: string) => {
    const copied = await writeClipboardText(payload)
    if (copied) {
      pushToast({ tone: 'success', title: `${what} copied`, message: `${message.partition}:${message.offset}` })
    } else {
      pushToast({ tone: 'error', title: 'Copy failed', message: clipboardFailureMessage() })
    }
  }

  const saveToFile = () => {
    const name = `kafka-${message.partition}-${message.offset}-${timestampForFilename()}.json`
    downloadTextFile(name, 'application/json', messageEnvelope(message))
    pushToast({ tone: 'success', title: 'Message saved', message: name })
  }

  const headers = Object.entries(message.headers ?? {})

  const formatted = pretty && isJsonFormat(message.format) ? formatJson(message.value) : null

  return (
    <div
      className="space-y-3 border-t border-border/60 bg-muted/10 px-4 py-3"
      onContextMenu={
        onContextMenu &&
        ((event) => {
          event.preventDefault()
          onContextMenu(event, fieldAt(event.target))
        })
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground">Key</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-xs"
              disabled={message.key === ''}
              onClick={() => void copyToClipboard(message.key, 'Key')}
            >
              <Copy className="h-3 w-3" />
              Copy
            </Button>
          </div>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-sm border border-border/70 bg-background/60 px-3 py-2 font-mono text-xs">
            {message.key === '' ? <span className="text-muted-foreground">(empty)</span> : <ControlBytesText text={message.key} />}
          </pre>
        </div>
        <div>
          <div className="mb-1 flex h-6 items-center text-[11px] text-muted-foreground">Metadata</div>
          <div className="rounded-sm border border-border/70 bg-background/60 px-3 py-2 font-mono text-xs text-muted-foreground">
            <div>partition {message.partition} · offset {message.offset}</div>
            <div className="mt-1">{message.timestamp}</div>
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center gap-2">
          <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
            Value <KafkaFormatBadge format={message.format} />
          </span>
          {isJsonFormat(message.format) && (
            <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPretty((current) => !current)}>
              {pretty ? 'Raw' : 'Formatted'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-xs"
            onClick={() => void copyToClipboard(prettyValue(message.value, message.format, pretty), 'Value')}
          >
            <Copy className="h-3 w-3" />
            Copy
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-xs"
            onClick={saveToFile}
            title="Save this message as a JSON file"
          >
            <Download className="h-3 w-3" />
            Save
          </Button>
          {onExpand && (
            <Button type="button" size="sm" variant="ghost" className="h-6 gap-1 px-2 text-xs" onClick={onExpand}>
              <Maximize2 className="h-3 w-3" />
              Expand
            </Button>
          )}
        </div>
        <pre
          className={`${tall ? 'max-h-[62vh]' : 'max-h-72'} overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-sm border border-border/70 bg-background/60 px-3 py-2 font-mono text-xs`}
        >
          {message.value === '' ? (
            <span className="text-muted-foreground">(empty)</span>
          ) : formatted !== null ? (
            <JsonFields text={formatted} linked={linked} onFollow={onFollow} />
          ) : (
            <ControlBytesText text={prettyValue(message.value, message.format, pretty)} />
          )}
        </pre>
      </div>

      {headers.length > 0 && (
        <div>
          <div className="mb-1 text-[11px] text-muted-foreground">Headers</div>
          <div className="overflow-x-auto rounded-sm border border-border/70">
            <table className="min-w-[260px] divide-y divide-border text-xs">
              <tbody className="divide-y divide-border/60">
                {headers.map(([key, value]) => (
                  <tr key={key}>
                    <td className="px-3 py-1.5 font-mono text-cyan-700 dark:text-cyan-300">{key}</td>
                    <td className="px-3 py-1.5 font-mono [overflow-wrap:anywhere]">
                      <ControlBytesText text={value} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
