import { Fragment, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, ChevronsDown, Download, FileJson, Filter, Loader2, Plus, Search, SlidersHorizontal, X } from 'lucide-react'
import { ControlBytesText } from '@/components/kafka/ControlBytesText'
import { KafkaFormatBadge } from '@/components/kafka/KafkaFormatBadge'
import { KafkaMessageDetail, messageEnvelope } from '@/components/kafka/KafkaMessageDetail'
import { KafkaMessageModal } from '@/components/kafka/KafkaMessageModal'
import { JsonFieldPickerDialog } from '@/components/kafka/JsonFieldPickerDialog'
import { KafkaFilterDialog } from '@/components/kafka/KafkaFilterDialog'
import { emptyCondition } from '@/components/kafka/KafkaConditionRows'
import { KafkaSeekControl } from '@/components/kafka/KafkaSeekControl'
import { describeConditions, describeScope } from '@/lib/kafkaSearchSummary'
import { EmptyState } from '@/components/EmptyState'
import {
  LINK_MENU_CAP,
  LINK_PREVIEW_CAP,
  LinkPickerDialog,
  type LinkPickerItem,
} from '@/components/links/LinkPickerDialog'
import { LinkedValue, type MenuPoint } from '@/components/links/LinkedValue'
import { InvestigateMenuItem } from '@/components/investigate/InvestigateMenuItem'
import { LinkEnd, LinkRoute } from '@/components/links/LinkEnd'
import { ErrorBanner } from '@/components/ErrorBanner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FloatingMenu, FloatingMenuItem, FloatingMenuLabel, FloatingMenuNote, FloatingMenuSeparator } from '@/components/ui/floating-menu'
import {
  extractMessageField,
  fieldLinks,
  linkedFields,
  linkValueFromMessage,
  type PinnedField,
} from '@/lib/links'
import { placeOfField } from '@/lib/investigate'
import { clipboardFailureMessage, writeClipboardText } from '@/lib/clipboard'
import { useToastStore } from '@/stores/toast'
import { cellValues, columnLabel, columnValues, NO_VALUE } from '@/lib/kafkaColumns'
import { downloadTextFile, timestampForFilename } from '@/lib/tableExport'
import { cn } from '@/lib/utils'
import {
  activeConditions,
  filterLoadedMessages,
  MAX_SCAN_MATCHES,
  seekIsSet,
  type KafkaDirection,
  type KafkaMatchCondition,
  type KafkaMatchMode,
  type KafkaMessageRow,
  type KafkaSeek,
} from '@/stores/kafka'
import type { LinkRecord } from '@/types/api'

// Expander, Part, Offset, Timestamp, Key, Value, Format. The expanded message
// spans these plus the JSON columns the user added.
const FIXED_COLUMNS = 7

// How many values of one cell the menu lists.
const CHOICE_CAP = 10

interface KafkaMessageBrowserProps {
  messages: KafkaMessageRow[]
  loading: boolean
  loadingOlder: boolean
  error: string | null
  hasMore: boolean
  partitionCount: number
  partitionFilter: number | null
  // Filter loaded (client-side).
  filterActive: boolean
  filterConditions: KafkaMatchCondition[]
  filterMode: KafkaMatchMode
  // Search topic (backend scan).
  searchActive: boolean
  searchConditions: KafkaMatchCondition[]
  searchMode: KafkaMatchMode
  scanning: boolean
  scanned: number
  // Record time the scan has reached, '' before the first step. Turns a bare
  // count into a position: on a topic of billions, "scanned 3.7M" says nothing
  // about whether the thing you want is still ahead.
  scanReached: string
  // Named in an exported file so it still says where it came from.
  topic: string
  // Chosen JSON paths shown as their own columns, in order.
  columns: string[]
  onAddColumn: (path: string) => void
  onRemoveColumn: (path: string) => void
  // Retained messages across every partition, for the share the scan covered.
  topicMessages: number
  scanPartial: boolean
  // The search stopped because it filled up on matches, not because the log ran
  // out. Continuing is not offered: there is nowhere to put more rows.
  scanLimitReached: boolean
  // Browse anchor — where reading starts. Composes with the search above rather
  // than replacing it: the seek narrows the range, the search narrows the rows.
  seek: KafkaSeek
  partitionsWindowed: number
  partitionsTotal: number
  // Which end of the log the tab reads from. Changes what "more" means, so it
  // also changes the paging button's wording.
  direction: KafkaDirection
  onPartitionChange: (partition: number | null) => void
  // Awaited by the search dialog, which must not start scanning until the
  // anchor has moved.
  onSeekChange: (seek: KafkaSeek) => void | Promise<void>
  onDirectionChange: (direction: KafkaDirection) => void
  onRefresh: () => void
  onLoadOlder: () => void
  onFilterLoaded: (conditions: KafkaMatchCondition[], mode: KafkaMatchMode) => void
  onClearFilter: () => void
  onSearchTopic: (conditions: KafkaMatchCondition[], mode: KafkaMatchMode) => void
  onScanMore: () => void
  onScanAll: () => void
  onCancelScanAll: () => void
  deepScanning: boolean
  deepScanCanceled: boolean
  onCancelScan: () => void
  onClearSearch: () => void
  links: LinkRecord[]
  /** `message` is where the link starts, so the opened tab can lead back to it. */
  onOpenLink: (link: LinkRecord, value: string, message: KafkaMessageRow) => void
  onCreateLink: (message: KafkaMessageRow, field?: PinnedField) => void
  reverseLinks: LinkRecord[]
  onOpenReverse: (link: LinkRecord, value: string, message: KafkaMessageRow) => void
  /** A message to open and scroll to, see revealMessage in the store. */
  reveal: { partition: number; offset: number } | null
  onRevealed: () => void
  // Point at this topic but cannot be walked back to their source.
  inboundOnlyLinks: LinkRecord[]
  // Links elsewhere on this connection: the preview set (what the menu does not
  // already list) and the full set the dialog shows.
  otherConnectionLinks: LinkRecord[]
  allConnectionLinks: LinkRecord[]
  connId: string
}

const allPartitions = '__all__'

// A scan is blind when the topic is far larger than one pass can cover and
// nothing says where to start. The threshold is the point where a single step's
// 5000 records stop being a meaningful sample — below it a full walk is still
// plausible and the warning would only be noise.
const BLIND_SCAN_MESSAGES = 10_000_000

export function seekIsBlind(topicMessages: number, seek: KafkaSeek): boolean {
  return !seekIsSet(seek) && topicMessages >= BLIND_SCAN_MESSAGES
}

/**
 * Matched messages as a file, wrapped in what the array alone could not say.
 *
 * A bare list is indistinguishable from a complete answer, and these lists are
 * routinely not one: a scan gets cancelled, fills up on matches, or simply has
 * not reached the end. Someone opening this file a week later has no other way
 * to tell, so the wrapper names the topic it came from and whether the search
 * that produced it had finished.
 */
export function matchesExport(topic: string, messages: KafkaMessageRow[], complete: boolean): string {
  return messagesFile(topic, messages, { matches: messages.length, scan_complete: complete })
}

// The pages a browse has loaded, in the same wrapper: reached_end says whether
// the log goes on past them in the direction read.
export function loadedExport(topic: string, messages: KafkaMessageRow[], reachedEnd: boolean): string {
  return messagesFile(topic, messages, { loaded: messages.length, reached_end: reachedEnd })
}

function messagesFile(topic: string, messages: KafkaMessageRow[], about: Record<string, unknown>): string {
  const head = JSON.stringify({ topic, exported_at: new Date().toISOString(), ...about }, null, 2)
  const body = messages.map((message) => messageEnvelope(message, '    ')).join(',\n    ')
  const list = messages.length === 0 ? '[]' : `[\n    ${body}\n  ]`
  return `${head.slice(0, -2)},\n  "messages": ${list}\n}\n`
}

// Share of the topic a scan has covered. Below a tenth of a percent the figure
// rounds to "0.0%", which reads as "nothing happened" while the scan is in fact
// working — so anything that small is named as such instead.
export function formatScanShare(scanned: number, total: number): string {
  if (total <= 0) return ''
  const percent = (scanned / total) * 100
  if (percent < 0.1) return '<0.1% of the topic'
  return `${percent.toFixed(percent < 10 ? 1 : 0)}% of the topic`
}

// Local wall-clock, because that is the clock the reader compares against when
// they say "it happened around two". Seconds are kept: a scan crosses a minute
// in far less than a minute.
function formatReached(rfc: string): string {
  const parsed = new Date(rfc)
  if (Number.isNaN(parsed.getTime())) return rfc
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${pad(parsed.getDate())}.${pad(parsed.getMonth() + 1)} ` +
    `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`
  )
}

function valuePreview(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim()
  return collapsed.length > 120 ? `${collapsed.slice(0, 120)}…` : collapsed
}

export function KafkaMessageBrowser({
  messages,
  loading,
  loadingOlder,
  error,
  hasMore,
  partitionCount,
  partitionFilter,
  filterActive,
  filterConditions,
  filterMode,
  searchActive,
  searchConditions,
  searchMode,
  scanning,
  scanned,
  scanReached,
  topic,
  columns,
  onAddColumn,
  onRemoveColumn,
  topicMessages,
  scanPartial,
  scanLimitReached,
  seek,
  partitionsWindowed,
  partitionsTotal,
  direction,
  onPartitionChange,
  onSeekChange,
  onDirectionChange,
  onRefresh,
  onLoadOlder,
  onFilterLoaded,
  onClearFilter,
  onSearchTopic,
  onScanMore,
  onScanAll,
  onCancelScanAll,
  deepScanning,
  deepScanCanceled,
  onCancelScan,
  onClearSearch,
  links,
  onOpenLink,
  onCreateLink,
  reverseLinks,
  onOpenReverse,
  reveal,
  onRevealed,
  inboundOnlyLinks,
  otherConnectionLinks,
  allConnectionLinks,
  connId,
}: KafkaMessageBrowserProps) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const [modalMessage, setModalMessage] = useState<KafkaMessageRow | null>(null)
  const pushToast = useToastStore((state) => state.push)
  // Following a link leaves this message, so the Expand dialog closes with it.
  const followLink = (link: LinkRecord, value: string, message: KafkaMessageRow) => {
    setModalMessage(null)
    onOpenLink(link, value, message)
  }
  const followBack = (link: LinkRecord, value: string, message: KafkaMessageRow) => {
    setModalMessage(null)
    onOpenReverse(link, value, message)
  }
  // The draft the dialog edits. Applied only when Filter loaded or Search topic
  // runs, so opening the dialog and closing it changes nothing on screen.
  // Seeded from what the tab already applies: the view is keyed by tab, so a
  // tab switch mounts it afresh and the draft starts from this tab's search.
  const [conditions, setConditions] = useState<KafkaMatchCondition[]>(() =>
    searchConditions.length > 0 ? searchConditions : filterActive ? filterConditions : [{ ...emptyCondition }]
  )
  const [mode, setMode] = useState<KafkaMatchMode>(() =>
    searchConditions.length > 0 ? searchMode : filterActive ? filterMode : 'and'
  )
  const [filterDialogOpen, setFilterDialogOpen] = useState(false)
  // Which condition the field picker is filling.
  const [pickerIndex, setPickerIndex] = useState(0)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    message: KafkaMessageRow
    field?: PinnedField
    // A column cell that holds several values: the user says which one is meant.
    choices?: PinnedField[]
    inModal?: boolean
  } | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  // A scan that was cancelled, filled up on matches, or still has log ahead of
  // it did not answer the question in full, and the file has to say so.
  const scanComplete = !scanning && !deepScanning && !deepScanCanceled && !scanLimitReached && !scanPartial && !hasMore
  const [pickerOpen, setPickerOpen] = useState(false)
  // The message is captured alongside the group: opening the dialog closes the
  // floating menu, and the topic/reverse lists resolve their values from it.
  const [linkPicker, setLinkPicker] = useState<{
    group: 'topic' | 'reverse' | 'connection'
    message: KafkaMessageRow | null
  } | null>(null)

  // Seed the draft when a search is set programmatically (e.g. a link jump
  // populates the topic scan) so the user sees and can refine what is being
  // searched. Guarded on a non-empty set so clearing a search never wipes what
  // the user typed.
  useEffect(() => {
    if (searchConditions.length > 0) {
      setConditions(searchConditions)
      setMode(searchMode)
    }
  }, [searchConditions, searchMode])

  // The visible table rows: raw loaded messages, narrowed by the client-side
  // "Filter loaded" predicate when one is applied. During a topic search the
  // messages ARE the scan matches and no client filter applies.
  const visibleMessages = useMemo(
    () => (filterActive ? filterLoadedMessages(messages, filterConditions, filterMode) : messages),
    [filterActive, filterConditions, filterMode, messages]
  )

  useEffect(() => {
    if (!reveal || loading) return
    const rowKey = `${reveal.partition}:${reveal.offset}`
    const present = visibleMessages.some((row) => `${row.partition}:${row.offset}` === rowKey)
    if (present) setExpanded(rowKey)
    // The next frame: the row is open by then, and the view's own first load,
    // which looks at reveal, has already run.
    const frame = requestAnimationFrame(() => {
      if (present) document.querySelector(`[data-message="${rowKey}"]`)?.scrollIntoView({ block: 'center' })
      else if (!error) {
        pushToast({ tone: 'error', title: 'Message not found', message: `${rowKey} is no longer in the topic` })
      }
      onRevealed()
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, loading, visibleMessages])

  const linkPickerItems = useMemo<LinkPickerItem[]>(() => {
    if (!linkPicker) return []
    const message = linkPicker.message
    if (linkPicker.group === 'topic' && message) {
      return links.map((link) => {
        const value = linkValueFromMessage(link, message.value)
        return {
          id: link.id,
          label: <LinkEnd link={link} end="target" value={value} missing={link.key_field ? 'no key for this value' : 'field missing'} wrap />,
          disabled: value === null,
          onPick: () => {
            if (value !== null) followLink(link, value, message)
          },
        }
      })
    }
    if (linkPicker.group === 'reverse' && message) {
      return reverseLinks.map((link) => {
        const value = extractMessageField(message.value, link.target_field ?? '')
        return {
          id: link.id,
          label: <LinkEnd link={link} end="source" value={value} wrap />,
          disabled: value === null,
          onPick: () => {
            if (value !== null) followBack(link, value, message)
          },
        }
      })
    }
    // Reference only: these belong to other topics, so this message holds no
    // value to follow them with.
    return allConnectionLinks.map((link) => ({
      id: link.id,
      label: <LinkRoute link={link} here={connId} wrap />,
    }))
  }, [linkPicker, links, reverseLinks, allConnectionLinks, connId, onOpenLink, onOpenReverse])

  // Clearing means the query is gone, dialog included — the Filters badge
  // counts what the dialog holds, so a leftover draft read as a filter that was
  // still on.
  const resetDraft = (clear: () => void) => () => {
    clear()
    setConditions([{ ...emptyCondition }])
    setMode('and')
  }

  const openMenu = (event: MouseEvent, message: KafkaMessageRow, field?: PinnedField | null, inModal?: boolean) => {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY, message, field: field ?? undefined, inModal })
  }

  // A right-click on a JSON column means that field, not the whole message.
  const openCellMenu = (event: MouseEvent, message: KafkaMessageRow, path: string) => {
    const found = cellValues(message.value, message.format, path).map((value) => ({ path, value }))
    if (found.length === 0) return
    event.stopPropagation()
    openMenu(event, message, found.length === 1 ? found[0] : null)
    if (found.length > 1) setMenu((current) => current && { ...current, choices: found })
  }

  const linked = useMemo(() => linkedFields(links, reverseLinks), [links, reverseLinks])
  // A click on a linked value. One link that can open goes straight there, the
  // rest is the field menu, which also says why a link cannot be followed.
  const followField = (message: KafkaMessageRow, field: PinnedField, at: MenuPoint, inModal?: boolean) => {
    const own = fieldLinks(links, field.path)
    const back = reverseLinks.filter((link) => link.target_field === field.path)
    const value = own.length === 1 ? linkValueFromMessage(own[0], message.value, field) : null
    if (own.length === 1 && back.length === 0 && value !== null) followLink(own[0], value, message)
    else if (own.length === 0 && back.length === 1) followBack(back[0], field.value, message)
    else setMenu({ ...at, message, field, inModal })
  }
  const followCell = (message: KafkaMessageRow, path: string, at: MenuPoint) => {
    const found = cellValues(message.value, message.format, path).map((value) => ({ path, value }))
    if (found.length === 1) followField(message, found[0], at)
    else if (found.length > 1) setMenu({ ...at, message, choices: found })
  }

  const readyConditions = activeConditions(conditions)
  const canFilter = readyConditions.length > 0 && !searchActive && messages.length > 0
  const canSearch = readyConditions.length > 0 && !scanning

  // Enter applies the cheap, instant client-side filter — never the expensive
  // topic scan, which stays an explicit, confirmed button click.
  const submitFilter = (event: FormEvent) => {
    event.preventDefault()
    if (!canFilter) return
    onFilterLoaded(readyConditions, mode)
  }

  // The field menu: links that this one field can follow, read with the value
  // the user clicked, so an array element or one of two equal ids opens the
  // record that belongs to it.
  const fieldMenu = (open: NonNullable<typeof menu>, field: PinnedField) => {
    const own = fieldLinks(links, field.path)
    const back = reverseLinks.filter((link) => link.target_field === field.path)
    const done = () => setMenu(null)
    const copy = async (text: string, what: string) => {
      setMenu(null)
      const copied = await writeClipboardText(text)
      pushToast(
        copied
          ? { tone: 'success', title: `${what} copied`, message: text }
          : { tone: 'error', title: 'Copy failed', message: clipboardFailureMessage() }
      )
    }
    return (
      <FloatingMenu x={open.x} y={open.y} onClose={() => setMenu(null)}>
        <FloatingMenuLabel>
          <span className="font-mono">
            {field.path} = {field.value}
          </span>
        </FloatingMenuLabel>
        {own.length === 0 && <FloatingMenuItem disabled>No links from this field</FloatingMenuItem>}
        {own.map((link) => {
          const value = linkValueFromMessage(link, open.message.value, field)
          return (
            <FloatingMenuItem
              key={link.id}
              disabled={value === null}
              onClick={() => {
                if (value !== null) followLink(link, value, open.message)
                done()
              }}
            >
              <LinkEnd link={link} end="target" value={value} missing={link.key_field ? 'no key for this value' : 'field missing'} />
            </FloatingMenuItem>
          )
        })}
        {back.length > 0 && <FloatingMenuSeparator />}
        {back.length > 0 && <FloatingMenuLabel>Back to source</FloatingMenuLabel>}
        {back.map((link) => (
          <FloatingMenuItem
            key={`back-${link.id}`}
            onClick={() => {
              followBack(link, field.value, open.message)
              done()
            }}
          >
            <LinkEnd link={link} end="source" value={field.value} />
          </FloatingMenuItem>
        ))}
        <FloatingMenuSeparator />
        <InvestigateMenuItem
          {...placeOfField(links, connId, topic, open.message.value, field)}
          onPick={done}
        />
        <FloatingMenuItem
          onClick={() => {
            onCreateLink(open.message, field)
            setMenu(null)
          }}
        >
          {`+ Create link from ${field.path}…`}
        </FloatingMenuItem>
        <FloatingMenuItem onClick={() => void copy(field.value, 'Value')}>Copy value</FloatingMenuItem>
        <FloatingMenuItem onClick={() => void copy(field.path, 'Path')}>Copy path</FloatingMenuItem>
      </FloatingMenu>
    )
  }

  // One menu at a time: the field menu when the click hit a field, otherwise
  // the whole message's menu. Over the Expand dialog it renders inside the
  // dialog, which treats anything outside it as a click away.
  const menuNode = !menu ? null : menu.field ? (
    fieldMenu(menu, menu.field)
  ) : menu.choices ? (
    <FloatingMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
      <FloatingMenuLabel>
        <span className="font-mono">{menu.choices[0].path}</span> has {menu.choices.length} values
      </FloatingMenuLabel>
      {menu.choices.slice(0, CHOICE_CAP).map((choice) => (
        <FloatingMenuItem key={choice.value} onClick={() => setMenu({ ...menu, field: choice, choices: undefined })}>
          <span className="font-mono">{choice.value}</span>
        </FloatingMenuItem>
      ))}
      {menu.choices.length > CHOICE_CAP && (
        <FloatingMenuItem disabled>{`${menu.choices.length - CHOICE_CAP} more: expand the message`}</FloatingMenuItem>
      )}
    </FloatingMenu>
  ) : (
      <FloatingMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
        <FloatingMenuLabel>Open linked record</FloatingMenuLabel>
        {/* Scoped to this group, which lists only links whose SOURCE is this
            topic. Saying "no links for this topic" claimed more than the
            group knows, and contradicted the inbound and elsewhere groups
            right below it. */}
        {links.length === 0 && <FloatingMenuItem disabled>No links from this topic</FloatingMenuItem>}
        {links.slice(0, LINK_MENU_CAP).map((link) => {
          const value = linkValueFromMessage(link, menu.message.value)
          return (
            <FloatingMenuItem
              key={link.id}
              disabled={value === null}
              onClick={() => {
                if (value !== null) {
                  followLink(link, value, menu.message)
                }
                setMenu(null)
              }}
            >
              <LinkEnd link={link} end="target" value={value} missing={link.key_field ? 'no key for this value' : 'field missing'} />
            </FloatingMenuItem>
          )
        })}
        {links.length > LINK_MENU_CAP && (
          <FloatingMenuItem
            onClick={() => {
              setLinkPicker({ group: 'topic', message: menu.message })
              setMenu(null)
            }}
          >
            {`Show all (${links.length})…`}
          </FloatingMenuItem>
        )}
        {reverseLinks.length > 0 && <FloatingMenuSeparator />}
        {reverseLinks.length > 0 && <FloatingMenuLabel>Back to source</FloatingMenuLabel>}
        {reverseLinks.slice(0, LINK_MENU_CAP).map((link) => {
          const value = extractMessageField(menu.message.value, link.target_field ?? '')
          return (
            <FloatingMenuItem
              key={`rev-${link.id}`}
              disabled={value === null}
              onClick={() => {
                if (value !== null) followBack(link, value, menu.message)
                setMenu(null)
              }}
            >
              <LinkEnd link={link} end="source" value={value} />
            </FloatingMenuItem>
          )
        })}
        {reverseLinks.length > LINK_MENU_CAP && (
          <FloatingMenuItem
            onClick={() => {
              setLinkPicker({ group: 'reverse', message: menu.message })
              setMenu(null)
            }}
          >
            {`Show all (${reverseLinks.length})…`}
          </FloatingMenuItem>
        )}
        {/* Point at this topic but cannot be walked back to their source, so
            they are shown, not followed. */}
        {inboundOnlyLinks.length > 0 && <FloatingMenuSeparator />}
        {inboundOnlyLinks.length > 0 && <FloatingMenuLabel>Points here · not reversible</FloatingMenuLabel>}
        {inboundOnlyLinks.slice(0, LINK_MENU_CAP).map((link) => (
          <FloatingMenuNote key={`in-${link.id}`}>
            <LinkRoute link={link} here={connId} />
          </FloatingMenuNote>
        ))}
        {/* What else this connection is wired to. Reference only -- these
            belong to other topics, so this message has no value to follow
            them with -- but without them a topic with no links of its own
            looked like a connection with none. */}
        {/* The separator belongs to the whole connection block, not just its
            preview: when every link on the connection is already listed above,
            the preview is empty but "Show all" still needs to stand apart. */}
        {allConnectionLinks.length > 0 && <FloatingMenuSeparator />}
        {otherConnectionLinks.length > 0 && <FloatingMenuLabel>Elsewhere on this connection</FloatingMenuLabel>}
        {otherConnectionLinks.slice(0, LINK_PREVIEW_CAP).map((link) => (
          <FloatingMenuNote key={`conn-${link.id}`}>
            <LinkRoute link={link} here={connId} />
          </FloatingMenuNote>
        ))}
        {allConnectionLinks.length > 0 && (
          <FloatingMenuItem
            onClick={() => {
              setLinkPicker({ group: 'connection', message: null })
              setMenu(null)
            }}
          >
            {`Show all ${allConnectionLinks.length} on this connection…`}
          </FloatingMenuItem>
        )}
        <FloatingMenuSeparator />
        <FloatingMenuItem
          onClick={() => {
            onCreateLink(menu.message)
            setMenu(null)
          }}
        >
          + Create link…
        </FloatingMenuItem>
      </FloatingMenu>
  )

  return (
    <div className="relative space-y-3">
      {/* One line: what to read on the left, how to read it on the right. */}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={partitionFilter === null ? allPartitions : String(partitionFilter)}
          onValueChange={(value) => onPartitionChange(value === allPartitions ? null : Number.parseInt(value, 10))}
        >
          <SelectTrigger className="h-8 w-36 text-xs" aria-label="Partition">
            <SelectValue placeholder="All partitions" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={allPartitions}>All partitions</SelectItem>
            {Array.from({ length: partitionCount }, (_, index) => (
              <SelectItem key={index} value={String(index)} className="font-mono text-xs">
                Partition {index}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <KafkaSeekControl
          seek={seek}
          partitionFilter={partitionFilter}
          partitionsWindowed={partitionsWindowed}
          partitionsTotal={partitionsTotal}
          disabled={loading || scanning}
          onApply={onSeekChange}
        />

        <div className="ml-auto flex items-center gap-2">
          {loading && messages.length > 0 && (
            <span className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Refreshing…
            </span>
          )}
          {/* Which end of the range paging starts from. Two states, so a
              segmented pair keeps the current one visible. */}
          <div className="flex h-8 items-center rounded-md border border-border p-0.5" role="group" aria-label="Read order">
            {(['newest', 'oldest'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={direction === option}
                disabled={loading || scanning}
                onClick={() => onDirectionChange(option)}
                className={cn(
                  'h-6 rounded-sm px-2 text-xs transition-colors disabled:opacity-50',
                  direction === option ? 'bg-secondary text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {option === 'newest' ? 'Newest' : 'Oldest'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <form onSubmit={submitFilter} className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-xs"
          onClick={() => setFilterDialogOpen(true)}
          title="Build the conditions a message must satisfy"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters
          {readyConditions.length > 0 && (
            <span className="rounded-sm bg-amber-500/15 px-1.5 text-[11px] text-amber-700 dark:text-amber-400">
              {readyConditions.length}
              {readyConditions.length > 1 ? ` ${mode}` : ''}
            </span>
          )}
        </Button>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-xs"
          disabled={!canFilter}
          title="Filter the messages already loaded below — instant, no request"
        >
          <Filter className="h-3.5 w-3.5" />
          Filter loaded
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-xs"
          disabled={!canSearch}
          onClick={() => setConfirmOpen(true)}
          title="Scan the whole topic on the server — slower, one request per step"
        >
          <Search className="h-3.5 w-3.5" />
          Search topic
        </Button>
        {/* Whole messages as they are on screen, every page loaded so far and
            narrowed by Filter loaded, written by the browser. A search has
            Export matches for the same. */}
        {!searchActive && visibleMessages.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            onClick={() => {
              const name = `kafka-messages-${timestampForFilename()}.json`
              downloadTextFile(name, 'application/json', loadedExport(topic, visibleMessages, !hasMore))
            }}
            title={`Save the ${visibleMessages.length} messages shown below as one JSON file`}
          >
            <FileJson className="h-3.5 w-3.5" />
            Save loaded
          </Button>
        )}
      </form>

      <KafkaFilterDialog
        open={filterDialogOpen}
        conditions={conditions}
        mode={mode}
        onOpenChange={setFilterDialogOpen}
        onConditionsChange={setConditions}
        onPickField={(index) => {
          setPickerIndex(index)
          setPickerOpen(true)
        }}
      />

      {/* What the table below is narrowed by, as applied — not the draft in
          the dialog. Two tabs on two topics read differently at a glance. */}
      {(searchActive || filterActive) && (
        <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
          <span className="text-foreground">{searchActive ? 'Searching' : 'Filtering loaded'}</span>{' '}
          {searchActive
            ? describeConditions(searchConditions, searchMode)
            : describeConditions(filterConditions, filterMode)}{' '}
          · {describeScope(partitionFilter, seek, direction)}
        </p>
      )}

      {filterActive && (
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <span>
            Filtered {messages.length.toLocaleString()} loaded messages · {visibleMessages.length.toLocaleString()} matches
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-1.5 text-xs"
            onClick={resetDraft(onClearFilter)}
          >
            <X className="h-3 w-3" />
            Clear filter
          </Button>
        </div>
      )}

      {searchActive && (
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
          {scanning && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
          <span>
            {scanning || deepScanning ? 'Scanning… ' : ''}Scanned {scanned.toLocaleString()}
            {/* The share is what makes the count mean something. A quarter of a
                percent reads very differently from a quarter of the topic, and
                the number alone cannot tell them apart. */}
            {topicMessages > 0 && ` (${formatScanShare(scanned, topicMessages)})`} ·{' '}
            {messages.length.toLocaleString()} matches
            {/* Where the walk has got to. The searcher usually knows roughly
                when the record was written, so this is the one figure that says
                whether to keep going or to seek and start again. */}
            {scanReached !== '' && ` · reached ${formatReached(scanReached)}`}
            {!scanning && !deepScanning && deepScanCanceled && hasMore && ' · canceled'}
            {/* The match ceiling outranks the budget note: both mean "stopped
                early", but this one also explains why there is no way to
                continue, so saying anything else here would be misleading. */}
            {!scanning && !deepScanning && !deepScanCanceled && scanLimitReached && ' · stopped at the match limit'}
            {!scanning && !deepScanning && !deepScanCanceled && !scanLimitReached && scanPartial && ' · stopped at scan budget'}
            {!scanning && !deepScanning && !scanLimitReached && !hasMore && (direction === 'oldest' ? ' · reached end' : ' · reached beginning')}
          </span>
          {/* Matches already live in the browser — the scan put them there — so
              this writes a file without asking the server for anything. One
              JSON array rather than an archive: greppable, opens anywhere, and
              needs no zip library to produce or to read.
              
              Offered while the scan is still running, too. It used to wait for
              the scan to stop, on the grounds that a growing set makes for a
              stale snapshot — but the file records scan_complete, which says
              exactly that, and on a topic of twelve billion the scan never
              stops on its own. All the gate did was make you press Cancel to
              unlock a button. */}
          {messages.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-1.5 text-xs"
              onClick={() => {
                const name = `kafka-matches-${timestampForFilename()}.json`
                downloadTextFile(name, 'application/json', matchesExport(topic, messages, scanComplete))
              }}
              title={
                scanComplete
                  ? `Save all ${messages.length} matched messages as one JSON file`
                  : `Save the ${messages.length} matches found so far — the scan did not finish`
              }
            >
              <Download className="h-3 w-3" />
              Export matches
            </Button>
          )}
          {scanning || deepScanning ? (
            // Во время автопрохода эта кнопка обязана значить то же, что и
            // большая внизу: оборвать ВЕСЬ цикл. Иначе она гасила бы только
            // текущий шаг, а цикл шёл бы дальше — два «Cancel» с разным смыслом.
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-1.5 text-xs"
              onClick={deepScanning ? onCancelScanAll : onCancelScan}
            >
              <X className="h-3 w-3" />
              Cancel
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-1.5 text-xs"
              onClick={resetDraft(onClearSearch)}
            >
              <X className="h-3 w-3" />
              Clear search
            </Button>
          )}
        </div>
      )}

      {error && <ErrorBanner message={error} onRetry={onRefresh} />}

      {!error && visibleMessages.length === 0 && !loading && !scanning ? (
        <EmptyState
          variant="no_tables"
          compact
          title={searchActive ? 'No matches' : filterActive ? 'No loaded matches' : 'No messages'}
          description={
            searchActive
              ? 'No messages matched the scanned windows. Try “Scan more” to look deeper.'
              : filterActive
                ? 'No loaded messages match this filter. Adjust the path or value, or clear the filter.'
                : 'The selected partitions returned no messages in the newest window.'
          }
        />
      ) : (
        <div className="[container-type:inline-size] overflow-x-auto rounded-sm border border-border/70">
          {/* Fixed layout: CSS ignores max-width on auto-layout table cells, so a
              single-line JSON value would otherwise stretch the table (and the
              expanded detail row with it) far past the viewport. */}
          <table className="w-full min-w-full table-fixed divide-y divide-border text-sm">
            <thead className="group/head bg-muted/30 text-left text-[11px] text-muted-foreground">
              <tr>
                {/* In the first column, not after the last one. Parked at the
                    end it sat behind a horizontal scroll — invisible until you
                    dragged the table sideways, which nobody does on a hunch —
                    and it drifted further right with every column added. Here
                    it stays put however many columns there are. */}
                <th className="w-8 px-1 py-2">
                  <button
                    type="button"
                    onClick={() => { setPickerIndex(-1); setPickerOpen(true) }}
                    title="Show a JSON field as its own column"
                    aria-label="Add a column"
                    className="flex h-5 w-5 items-center justify-center rounded-sm border border-border text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </th>
                <th className="w-14 px-3 py-2">Part</th>
                <th className="w-32 px-3 py-2">Offset</th>
                <th className="w-52 px-3 py-2">Timestamp</th>
                <th className="w-48 px-3 py-2">Key</th>
                {/* Chosen fields sit before Value: what you asked for reads
                    first, and the raw payload stays as a tail that still shows
                    when a message is not the shape you assumed. */}
                {columns.map((path) => (
                  <th
                    key={path}
                    className="w-40 px-3 py-2"
                    title={`${path} — right-click to remove`}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      onRemoveColumn(path)
                    }}
                  >
                    <span className="flex items-center gap-1 truncate normal-case">
                      <span className="truncate">{columnLabel(path)}</span>
                      <X
                        className="h-3 w-3 shrink-0 cursor-pointer opacity-0 transition-opacity hover:text-foreground group-hover/head:opacity-60"
                        onClick={(event) => {
                          event.stopPropagation()
                          onRemoveColumn(path)
                        }}
                      />
                    </span>
                  </th>
                ))}
                {/* Value keeps a floor rather than sharing the remainder: under
                    table-fixed a few added columns drove it to zero width and
                    the payload vanished from the table entirely. */}
                <th className="w-[28rem] min-w-[16rem] px-3 py-2">Value</th>
                <th className="w-20 px-3 py-2">Format</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {visibleMessages.map((message) => {
                const rowKey = `${message.partition}:${message.offset}`
                const isExpanded = expanded === rowKey
                return (
                  <Fragment key={rowKey}>
                    <tr
                      data-message={rowKey}
                      className="cursor-pointer transition-colors hover:bg-muted/30"
                      onClick={() => setExpanded(isExpanded ? null : rowKey)}
                      onContextMenu={(event) => openMenu(event, message)}
                    >
                      <td className="px-2 py-2 text-muted-foreground">
                        {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs">{message.partition}</td>
                      <td className="truncate px-3 py-2 font-mono text-xs">{message.offset}</td>
                      <td className="truncate px-3 py-2 font-mono text-xs text-muted-foreground">{message.timestamp}</td>
                      <td className="truncate px-3 py-2 font-mono text-xs text-cyan-700 dark:text-cyan-300">
                        {message.key || <span className="text-muted-foreground">—</span>}
                      </td>
                      {columnValues(message.value, message.format, columns).map((cell, at) => (
                        <td
                          key={columns[at]}
                          className="truncate px-3 py-2 font-mono text-xs"
                          onContextMenu={(event) => openCellMenu(event, message, columns[at])}
                          title={cell === NO_VALUE ? `${columns[at]} is not in this message` : cell}
                        >
                          {cell === NO_VALUE ? (
                            <span className="text-muted-foreground">{cell}</span>
                          ) : linked.has(columns[at]) ? (
                            <LinkedValue
                              hint={linked.get(columns[at])!}
                              onFollow={(point) => followCell(message, columns[at], point)}
                            >
                              {cell}
                            </LinkedValue>
                          ) : (
                            cell
                          )}
                        </td>
                      ))}
                      <td className="truncate px-3 py-2 font-mono text-xs">
                        <ControlBytesText text={valuePreview(message.value)} />
                      </td>
                      <td className="px-3 py-2">
                        <KafkaFormatBadge format={message.format} />
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={FIXED_COLUMNS + columns.length} className="p-0">
                          {/* As wide as the visible part of the table, and it
                              stays there: added columns make the table scroll
                              sideways, the message should not go with it. */}
                          <div className="sticky left-0 w-[100cqw]">
                            <KafkaMessageDetail
                              message={message}
                              onExpand={() => setModalMessage(message)}
                              onContextMenu={(event, field) => openMenu(event, message, field)}
                              linked={linked}
                              onFollow={(field, at) => followField(message, field, at)}
                            />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {hasMore &&
        (searchActive ? (
          deepScanning ? (
            // Во время автоцикла единственное осмысленное действие — прервать
            // его: найденное и счётчик прочитанного остаются на экране.
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 w-full gap-1.5 text-xs"
              onClick={onCancelScanAll}
            >
              <X className="h-3.5 w-3.5" />
              Cancel · scanned {scanned.toLocaleString()}
            </Button>
          ) : scanLimitReached ? (
            // Продолжать некуда: место под результаты кончилось, а не лог.
            // Кнопки убраны, потому что нажатие всё равно не добавило бы ни
            // одной строки — вместо этого написано, что делать дальше.
            <p className="rounded-sm border border-border/70 bg-muted/20 px-3 py-2 font-mono text-[11px] text-muted-foreground">
              Stopped at {MAX_SCAN_MATCHES.toLocaleString()} matches. Narrow the search — by value, partition or seek — to
              look further into the log.
            </p>
          ) : (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 flex-1 gap-1.5 text-xs"
                disabled={scanning}
                onClick={onScanMore}
              >
                {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ChevronsDown className="h-3.5 w-3.5" />}
                {scanning ? 'Scanning…' : 'Scan more'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 flex-1 gap-1.5 text-xs"
                disabled={scanning}
                onClick={onScanAll}
                title="Keep scanning older messages until the beginning of the log. Cancel anytime — matches found so far stay."
              >
                <ChevronsDown className="h-3.5 w-3.5" />
                Search all
              </Button>
            </div>
          )
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-full gap-1.5 text-xs"
            disabled={loadingOlder}
            onClick={onLoadOlder}
          >
            {loadingOlder ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ChevronsDown className="h-3.5 w-3.5" />}
            {loadingOlder
              ? direction === 'oldest'
                ? 'Loading newer messages…'
                : 'Loading older messages…'
              : direction === 'oldest'
                ? 'Load newer messages'
                : 'Load older messages'}
          </Button>
        ))}

      <KafkaMessageModal
        message={modalMessage}
        onClose={() => setModalMessage(null)}
        onContextMenu={(event, field) => modalMessage && openMenu(event, modalMessage, field, true)}
        linked={linked}
        onFollow={(field, at) => modalMessage && followField(modalMessage, field, at, true)}
      >
        {menu?.inModal && menuNode}
      </KafkaMessageModal>

      <JsonFieldPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        messages={messages}
        onUseField={(path) => {
          // Index -1 means the picker was opened by the table's "+", not by a
          // condition row. One dialog, two callers, no second field tree.
          if (pickerIndex < 0) {
            onAddColumn(path)
            return
          }
          setConditions((current) =>
            current.map((condition, at) => (at === pickerIndex ? { ...condition, field: path } : condition))
          )
        }}
      />

      <LinkPickerDialog
        open={linkPicker !== null}
        onOpenChange={(next) => {
          if (!next) setLinkPicker(null)
        }}
        title={
          linkPicker?.group === 'reverse'
            ? 'Back to source'
            : linkPicker?.group === 'connection'
            ? 'Links on this connection'
            : 'Open linked record'
        }
        items={linkPickerItems}
      />

      {menu && !menu.inModal && menuNode}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Search the whole topic?</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Scans the topic on the server one budgeted step at a time and shows matches as they are found. Each step is a request that can take several seconds. Continue deeper with “Scan more”,
            and cancel a running step anytime.
          </p>

          {/* Said before the scan starts, not after an hour of it. A budgeted
              walk over a topic this size covers a sliver, and a search with no
              starting point spends that sliver on the newest records — which is
              the wrong end unless what you want happened just now. The seek is
              already in the toolbar; the reader just has to be told it matters
              here. */}
          {seekIsBlind(topicMessages, seek) && (
            <div className="flex items-start gap-2 rounded-sm border border-amber-500/35 bg-amber-500/[0.08] px-3 py-2 text-xs leading-relaxed">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-500" />
              <span className="text-muted-foreground">
                This topic holds about {topicMessages.toLocaleString()} messages, and one pass covers a small
                fraction of it. If you know roughly when the record was written, set{' '}
                <span className="text-foreground">From → Time</span> in the toolbar and seek there first — the
                search continues from wherever the seek put you.
              </span>
            </div>
          )}

          {/* What will run, read from the toolbar. The start point is set
              there and only there, so the search never runs from a time other
              than the one the toolbar shows. */}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
            <dt className="text-muted-foreground">Match</dt>
            <dd>{describeConditions(readyConditions, mode)}</dd>
            <dt className="text-muted-foreground">Read</dt>
            <dd>{describeScope(partitionFilter, seek, direction)}</dd>
          </dl>
          <p className="text-[11px] text-muted-foreground">
            To read another part of the topic, cancel and set <span className="text-foreground">From</span> and{' '}
            <span className="text-foreground">To</span> in the toolbar.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setConfirmOpen(false)
                onSearchTopic(readyConditions, mode)
              }}
            >
              Search topic
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
