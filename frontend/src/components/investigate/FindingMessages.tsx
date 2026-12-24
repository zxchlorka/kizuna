import { useMemo, useState } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import { KafkaMessageDetail } from '@/components/kafka/KafkaMessageDetail'
import { Button } from '@/components/ui/button'
import { useOpenKafkaEvent } from '@/hooks/useOpenLink'
import { placeOfField, type LinkPlace } from '@/lib/investigate'
import { cn } from '@/lib/utils'
import type { Finding } from '@/stores/investigation'
import { useLinksStore } from '@/stores/links'

interface FindingMessagesProps {
  finding: Finding
  /** Other ids of the same topic, by path: a click goes on from them. */
  ids: Map<string, LinkPlace>
  onInvestigate: (place: LinkPlace, value: string) => void
}

/** The messages of a topic that carry the id, newest first. */
export function FindingMessages({ finding, ids, onInvestigate }: FindingMessagesProps) {
  const { place, messages } = finding
  const openEvent = useOpenKafkaEvent()
  const links = useLinksStore((state) => state.links)
  // Untouched, a single message is open: there is nothing to choose from.
  const [toggled, setToggled] = useState<string | null | undefined>(undefined)
  const rowKey = (index: number) => `${messages[index].partition}:${messages[index].offset}`
  const open = toggled === undefined && messages.length === 1 ? rowKey(0) : toggled
  const linked = useMemo(() => new Map([...ids.keys()].map((path) => [path, `Investigate ${path}`])), [ids])

  return (
    <ul>
      {messages.map((message, index) => {
        const key = rowKey(index)
        const expanded = key === open
        return (
          <li key={key} className="border-b border-border/70">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setToggled(expanded ? null : key)}
              className="flex h-9 w-full items-center gap-4 px-4 text-left font-mono text-xs outline-none transition-colors hover:bg-muted/40 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <ChevronRight
                className={cn(
                  'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                  expanded && 'rotate-90'
                )}
              />
              <span className="shrink-0 tabular-nums">{message.timestamp}</span>
              <span className="w-44 shrink-0 truncate tabular-nums text-muted-foreground">
                partition {message.partition}, offset {message.offset}
              </span>
              <span className="min-w-0 truncate text-muted-foreground">{message.value}</span>
            </button>
            {expanded && (
              <div className="bg-muted/10">
                <KafkaMessageDetail
                  message={message}
                  linked={linked}
                  onFollow={(field) => {
                    if (!ids.has(field.path)) return
                    const next = placeOfField(links, place.connId, place.scope, message.value, field)
                    onInvestigate(next.place, next.value)
                  }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="mb-4 ml-4 h-8 gap-1.5 text-xs"
                  onClick={() =>
                    openEvent({
                      connId: place.connId,
                      topic: place.scope,
                      partition: message.partition,
                      offset: message.offset,
                    })
                  }
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open message in topic
                </Button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
