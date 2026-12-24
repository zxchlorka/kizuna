import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ChevronsUpDown, ListTree, Plus, Search } from 'lucide-react'
import { ConnectionTypeIcon } from '@/components/ConnectionTypeIcon'
import { ConnectionPickerDialog } from '@/components/links/ConnectionPickerDialog'
import { JsonFieldPickerDialog } from '@/components/kafka/JsonFieldPickerDialog'
import { isUnfinishedCase, KeyCases } from '@/components/links/KeyCases'
import { TargetMatches } from '@/components/links/TargetMatches'
import { useKeySearch, type KeySearchState } from '@/components/links/useKeySearch'
import { useTargetMatches } from '@/components/links/useTargetMatches'
import { useValueSearch, type ValueSearchState } from '@/components/links/useValueSearch'
import { useTargetSuggestions } from '@/components/links/useTargetSuggestions'
import { useOpenLinkTarget } from '@/hooks/useOpenLink'
import { useConnectionStore } from '@/stores/connections'
import { useLinksStore } from '@/stores/links'
import { useToastStore } from '@/stores/toast'
import type { SampleRow } from '@/lib/jsonSchemaSample'
import { redisSeparator } from '@/lib/commandPalette'
import { connectionKind } from '@/lib/connectionKind'
import { getConnectionTagClass } from '@/lib/connectionTags'
import {
  idBeside,
  idsByKind,
  isKindField,
  keySubjects,
  likelyKind,
  readKey,
  type KeySearchResult,
  type KeySubject,
} from '@/lib/keyRules'
import { cn } from '@/lib/utils'
import {
  defaultRedisExtract,
  extractMessageField,
  extractPgColumn,
  isKeyTemplate,
  linkTargetLabel,
  linkValueFromMessage,
  mergeKeyCases,
  redisKeyMatchesPattern,
  redisSourceValue,
  sameLink,
  type PinnedField,
  type RedisSourceContext,
} from '@/lib/links'
import { RedisValueChoices } from '@/components/links/RedisValueChoices'
import {
  certainMatch,
  columnEntity,
  findTargetMatches,
  likelyColumn,
  objectsByName,
  pathEntity,
  patternEntity,
  type OpenObject,
  type TargetMatch,
} from '@/lib/linkTargets'
import type { KeyCase, LinkInput, LinkKind, LinkRecord, RedisExtract, TableRow } from '@/types/api'
import { findConnection } from '@/lib/databaseConnection'

interface CreateLinkDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  // create mode (source pre-filled from the view); optional in edit mode
  sourceConnId?: string
  sourceKind?: LinkKind
  sourceScope?: string
  sourceFieldOptions?: string[]
  /** Kafka: the message the link starts from. Gives the field tree and the preview. */
  sourceSample?: SampleRow
  /** Postgres: the row the link starts from. Gives the value and the preview. */
  sourceRow?: TableRow
  // opened from a concrete element: pre-select the extract mode and the field
  // the user right-clicked
  initialExtract?: RedisExtract
  /** Redis: the key on screen. Lists the ways it can give a value, with the values. */
  redisSource?: RedisSourceContext
  initialSourceField?: string
  /** The value the user clicked, which wins over a lookup by path (array elements). */
  initialSourceValue?: string
  /** Which element of each array was clicked: its neighbours fill the rest of the key. */
  initialSourceElement?: number[]
  /** Kafka: the loaded messages of the topic. They show the other kinds of id. */
  sourceMessages?: SampleRow[]
  // edit mode: pre-fill from an existing link and PUT on save
  editLink?: LinkRecord
}

const NO_MESSAGES: SampleRow[] = []
const NO_SUBJECTS: KeySubject[] = []

const labelClass = 'text-[11px] text-muted-foreground'
const inputClass =
  'h-8 w-full rounded-sm border border-border bg-background px-2 font-mono text-xs outline-none focus:border-foreground/30'

function keySearchText(state: KeySearchState): string | null {
  if (state.status === 'running') return 'Asking Redis which keys hold this value'
  if (state.status === 'failed') return `Could not ask Redis: ${state.message}`
  if (state.status !== 'done') return null
  const asked = `asked for ${state.asked} ${state.asked === 1 ? 'key' : 'keys'}`
  if (state.cases.length === 0 && state.own.length === 0) {
    return state.knownKeys === 0
      ? 'This connection shows no keys. Type how the key starts, like user:, and press Find again.'
      : `Nothing found, ${asked}. Type how the key starts, like user:, and press Find again.`
  }
  return state.missing.length > 0
    ? `Found, ${asked}. Nothing for ${state.missing.join(', ')}: fill it in or leave it empty.`
    : `Found, ${asked}.`
}

function valueSearchText(state: ValueSearchState, connId: string): string | null {
  if (state.status === 'idle' || state.connId !== connId) return null
  if (state.status === 'running') return 'Looking for this value in indexed columns'
  if (state.status === 'failed') return `Could not search: ${state.message}`
  const count = (total: number) => `${total} ${total === 1 ? 'column' : 'columns'}`
  const where = `${state.truncated ? 'the first ' : ''}${count(state.asked)} with an index`
  if (state.asked === 0) return 'No indexed column here can hold this value. Type the table yourself.'
  return state.found.length === 0
    ? `Not found, looked in ${where}. Type the table if its column has none.`
    : `Found in ${state.found.length} of ${where}.`
}

export function CreateLinkDialog({
  open,
  onOpenChange,
  sourceConnId,
  sourceKind,
  sourceScope,
  sourceFieldOptions = [],
  sourceSample,
  sourceRow,
  initialExtract,
  redisSource,
  initialSourceField,
  initialSourceValue,
  initialSourceElement,
  sourceMessages = NO_MESSAGES,
  editLink,
}: CreateLinkDialogProps) {
  const connections = useConnectionStore((state) => state.connections)
  const links = useLinksStore((state) => state.links)
  const createLink = useLinksStore((state) => state.create)
  const updateLink = useLinksStore((state) => state.update)
  const pushToast = useToastStore((state) => state.push)
  const openLinkTarget = useOpenLinkTarget()

  const isEdit = !!editLink
  const srcKind = (editLink?.source_kind ?? sourceKind) as LinkKind
  const srcConnId = editLink?.source_conn_id ?? sourceConnId ?? ''
  const initialScope = editLink?.source_scope ?? sourceScope ?? ''

  const [sourceField, setSourceField] = useState('')
  const [redisExtract, setRedisExtract] = useState<RedisExtract>('value_field')
  const [scopeInput, setScopeInput] = useState(initialScope)
  const [targetConnId, setTargetConnId] = useState('')
  const [targetTopic, setTargetTopic] = useState('')
  const [targetSearchField, setTargetSearchField] = useState('')
  const [keyPattern, setKeyPattern] = useState('')
  // The key is one pattern, or depends on a field and then has a pattern per value of it.
  const [keyDepends, setKeyDepends] = useState(false)
  const [keyField, setKeyField] = useState('')
  const [keyCases, setKeyCases] = useState<KeyCase[]>([])
  const [clicked, setClicked] = useState<PinnedField | undefined>()
  const [table, setTable] = useState('')
  const [column, setColumn] = useState('')
  const [pickedIds, setPickedIds] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  // Which input the field picker fills: the source field, or a {path} in the key.
  const [treeFor, setTreeFor] = useState<'source' | 'key' | null>(null)
  const [pickingTarget, setPickingTarget] = useState(false)
  const keyInputRef = useRef<HTMLInputElement>(null)
  const valueChoicesRef = useRef<HTMLDivElement>(null)
  const focusChoice = useRef(false)

  // (Re)initialize state whenever the dialog opens or the edited link changes.
  useEffect(() => {
    if (!open) return
    if (editLink) {
      setSourceField(editLink.source_field ?? '')
      setRedisExtract((editLink.source_extract as RedisExtract) ?? 'value_field')
      setScopeInput(editLink.source_scope ?? '')
      setTargetConnId(editLink.target_conn_id)
      setTargetTopic(editLink.target_topic ?? '')
      setTargetSearchField(editLink.target_field ?? '')
      setKeyPattern(editLink.key_pattern ?? '')
      setKeyDepends(!!editLink.key_field)
      setKeyField(editLink.key_field ?? '')
      setKeyCases(editLink.key_cases ?? [])
      setTable(editLink.table ?? '')
      setColumn(editLink.column ?? '')
    } else {
      setSourceField(initialSourceField ?? '')
      setRedisExtract(
        redisSource ? defaultRedisExtract(redisSource, sourceScope ?? '') : (initialExtract ?? 'value_field')
      )
      setScopeInput(sourceScope ?? '')
      setTargetConnId('')
      setTargetTopic('')
      setTargetSearchField('')
      setKeyPattern('')
      setKeyDepends(false)
      setKeyField('')
      setKeyCases([])
      setTable('')
      setColumn('')
    }
    setClicked(
      !editLink && initialSourceField && initialSourceValue !== undefined
        ? { path: initialSourceField, value: initialSourceValue, at: initialSourceElement }
        : undefined
    )
    setPickedIds([])
    setSaving(false)
    setPickingTarget(false)
    focusChoice.current = true
    // A Kafka link opened from the row, not a field, starts with the field picker open.
    setTreeFor(!editLink && sourceKind === 'kafka' && sourceSample && !initialSourceField ? 'source' : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editLink])

  useEffect(() => {
    if (!open || !focusChoice.current) return
    const checked = valueChoicesRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    if (checked) {
      focusChoice.current = false
      checked.focus()
    }
  })

  const sourceConn = findConnection(connections, srcConnId)
  const targetConn = findConnection(connections, targetConnId)
  const targetKind: LinkKind | null =
    targetConn?.type === 'redis'
      ? 'redis'
      : targetConn?.type === 'postgres'
        ? 'postgres'
        : targetConn?.type === 'kafka'
          ? 'kafka'
          : null
  const { objects, columns } = useTargetSuggestions(targetConnId, targetKind, table)

  const targetOptions = useMemo(
    () => connections.filter((conn) => conn.type === 'redis' || conn.type === 'postgres' || conn.type === 'kafka'),
    [connections]
  )
  const sampleRows = useMemo(
    () =>
      sourceSample
        ? [sourceSample]
        : redisSource?.stringValue
          ? [{ format: 'json', value: redisSource.stringValue }]
          : [],
    [sourceSample, redisSource?.stringValue]
  )
  // Opened on a Redis key: the dialog shows what each way of reading it gives.
  const redisGuided = srcKind === 'redis' && redisSource !== undefined

  const needsSourceField =
    srcKind === 'kafka' || srcKind === 'postgres' || (srcKind === 'redis' && redisExtract === 'value_field')

  // Для selection поле не обязательно: пустое = линк работает в любом месте
  // ключа, заданное = линк сужен до одного хэш-поля.
  const optionalSourceField = srcKind === 'redis' && redisExtract === 'selection'

  const effectiveScope = scopeInput.trim()
  // Several message fields can fill a Redis key; other sources hand over one value.
  const templateKey = srcKind === 'kafka' && isKeyTemplate(keyPattern)
  // An empty row is a value without a link.
  const filledCases = keyCases.filter((item) => item.pattern !== '')

  const sourceInvalid =
    saving ||
    !effectiveScope ||
    (needsSourceField && !sourceField) ||
    (srcKind === 'redis' && redisExtract === 'key_capture' && (effectiveScope.match(/\*/g)?.length ?? 0) !== 1)
  const invalid =
    sourceInvalid ||
    !targetKind ||
    (targetKind === 'redis' &&
      (keyDepends
        ? !keyField || filledCases.length === 0 || filledCases.some(isUnfinishedCase)
        : !templateKey && (keyPattern.match(/\*/g)?.length ?? 0) !== 1)) ||
    (targetKind === 'postgres' && (!table || !column)) ||
    (targetKind === 'kafka' && (!targetTopic || !targetSearchField))

  const source = {
    source_conn_id: srcConnId,
    source_kind: srcKind,
    source_scope: effectiveScope,
    source_field: needsSourceField || optionalSourceField ? sourceField || undefined : undefined,
    source_extract: srcKind === 'redis' ? redisExtract : undefined,
  }
  const payload = targetKind && {
    ...source,
    target_conn_id: targetConnId,
    target_kind: targetKind,
    target_topic: targetKind === 'kafka' ? targetTopic : undefined,
    target_field: targetKind === 'kafka' ? targetSearchField : undefined,
    key_pattern: targetKind === 'redis' && !keyDepends ? keyPattern : undefined,
    key_field: targetKind === 'redis' && keyDepends ? keyField : undefined,
    key_cases: targetKind === 'redis' && keyDepends ? filledCases : undefined,
    table: targetKind === 'postgres' ? table : undefined,
    column: targetKind === 'postgres' ? column : undefined,
  }

  // The clicked value stays pinned while the field is the one that was clicked.
  const pinned = clicked && sourceField === clicked.path ? clicked : undefined
  const redisValue =
    redisSource && redisGuided ? redisSourceValue(redisExtract, effectiveScope, sourceField, redisSource) : null
  const sourceValue = redisGuided
    ? redisValue
    : srcKind === 'kafka' && sourceSample && sourceField
      ? (pinned?.value ?? extractMessageField(sourceSample.value, sourceField))
      : srcKind === 'postgres' && sourceRow && sourceField
        ? extractPgColumn([], sourceRow, sourceField)
        : null
  // What the link would open for this message, worked out locally: nothing is
  // read from the target until the user asks to open it.
  const previewLink = payload && !invalid ? ({ ...payload, id: '' } as LinkRecord) : null
  // A key template reads several fields of the message, the rest take one value.
  const previewValue = !previewLink
    ? null
    : srcKind === 'kafka' && sourceSample
      ? linkValueFromMessage(previewLink, sourceSample.value, pinned)
      : sourceValue

  // What the source field identifies, by its name: users.id and user_id are both a user.
  const entity =
    srcKind === 'postgres'
      ? columnEntity(effectiveScope, sourceField)
      : srcKind === 'redis' && redisExtract === 'key_capture'
        ? patternEntity(effectiveScope)
        : pathEntity(sourceField)
  const subject = useMemo(
    () =>
      !open || sourceValue === null
        ? null
        : srcKind === 'kafka' && sourceSample
          ? keySubjects(sourceSample.value, sourceField, { value: sourceValue, at: pinned?.at })[0]
          : { path: sourceField, value: sourceValue, siblings: [] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, srcKind, sourceSample, sourceField, sourceValue, pinned?.at]
  )
  const separatorOf = (connId: string) => {
    const conn = findConnection(connections, connId)
    return conn ? redisSeparator(conn) : ':'
  }
  const valueSearch = useValueSearch(open ? sourceValue : null)
  const found = useTargetMatches(
    open ? sourceValue : null,
    entity,
    { connId: srcConnId, kind: srcKind, scope: effectiveScope },
    valueSearch.state.status === 'done' ? valueSearch.state.found : undefined
  )
  // Every id of the loaded messages, for the values the key may depend on.
  const subjects = useMemo(
    () =>
      open && srcKind === 'kafka' && sourceField
        ? sourceMessages.flatMap((message) => keySubjects(message.value, sourceField))
        : NO_SUBJECTS,
    [open, srcKind, sourceField, sourceMessages]
  )
  const casesOf = (field: string, of: KeySubject | null, others: KeySubject[], known: KeyCase[]) =>
    [...idsByKind(of ? [of, ...others] : others, field).keys()].map(
      (value) => known.find((item) => item.value === value) ?? { value, pattern: '' }
    )
  // c:<id> beside type = cookie is the key for cookies, not for every id.
  const matches =
    srcKind === 'kafka' && subject
      ? found.map((match): TargetMatch => {
          if (match.kind !== 'redis') return match
          const { named, kind } = readKey(match, subject, separatorOf(match.connId))
          return kind
            ? { ...match, keyPattern: undefined, keyField: kind.path, keyCase: { value: kind.value, pattern: named } }
            : match
        })
      : found
  const keySearch = useKeySearch(
    targetKind === 'redis' ? targetConnId : '',
    separatorOf(targetConnId),
    subject,
    subjects
  )

  const dependOn = (field: string, learned: KeyCase[] = []) => {
    setKeyDepends(true)
    setKeyField(field)
    // What the user wrote stays, what was found fills the empty rows.
    setKeyCases((current) => {
      const rows = casesOf(field, subject, subjects, current)
      return [
        ...rows.map((row) =>
          row.pattern.includes('*') ? row : (learned.find((item) => item.value === row.value) ?? row)
        ),
        ...learned.filter((item) => !rows.some((row) => row.value === item.value)),
      ]
    })
  }
  const applySearch = ({ own, kind, cases }: KeySearchResult) => {
    if (kind && cases.length > 0) dependOn(kind, cases)
    else if (own.length > 0) setKeyPattern(own[0].pattern)
  }

  // A key of its own per type is a guess the messages can support before the
  // user has to know that the dialog can do it.
  const chooseTarget = (connId: string) => {
    setTargetConnId(connId)
    const redis = findConnection(connections, connId)?.type === 'redis'
    if (isEdit || !redis || srcKind !== 'kafka' || !sourceSample || !subject || keyDepends || keyPattern) return
    // A link from type = cookie is about the id beside it.
    const id = isKindField(sourceField) ? idBeside(subject) : undefined
    const about = id ? keySubjects(sourceSample.value, id.path, { value: id.value, at: pinned?.at })[0] : subject
    if (id) {
      setSourceField(id.path)
      setClicked({ path: id.path, value: id.value, at: pinned?.at })
    }
    const kind = likelyKind(about)
    if (!kind) return
    const others = sourceMessages.flatMap((message) => keySubjects(message.value, about.path))
    setKeyDepends(true)
    setKeyField(kind.path)
    setKeyCases(casesOf(kind.path, about, others, []))
  }
  const applyValueSearch = (columnsFound: OpenObject[]) => {
    const others = columnsFound.filter((item) => item.connId !== srcConnId || item.object !== effectiveScope)
    const best = certainMatch(findTargetMatches(sourceValue, entity, others, Infinity), entity, others)
    if (best && !table) chooseMatches([best])
  }
  const namedObjects = objectsByName(entity, targetKind, objects)

  // A chosen table brings its column along. Only an empty field is filled, so
  // what the user typed or picked stays.
  useEffect(() => {
    if (columns.length > 0) setColumn((current) => current || likelyColumn(entity, table, columns))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns])

  const isFormTarget = (match: TargetMatch) =>
    match.connId === targetConnId &&
    (match.kind === 'redis'
      ? match.keyCase
        ? keyDepends &&
          match.keyField === keyField &&
          keyCases.some(({ value, pattern }) => value === match.keyCase?.value && pattern === match.keyCase.pattern)
        : !keyDepends && match.keyPattern === keyPattern
      : match.kind === 'postgres'
        ? match.table === table && match.column === column
        : match.topic === targetTopic && match.field === targetSearchField)

  const matchPayload = (match: TargetMatch): LinkInput => ({
    ...source,
    target_conn_id: match.connId,
    target_kind: match.kind,
    target_topic: match.topic,
    target_field: match.field,
    key_pattern: match.keyPattern,
    key_field: match.keyField,
    key_cases: match.keyCase && [match.keyCase],
    table: match.table,
    column: match.column,
  })
  const isLinked = (match: TargetMatch) =>
    links.some(
      (link) =>
        sameLink(link, matchPayload(match)) &&
        (!match.keyCase ||
          link.key_cases?.some(
            ({ value, pattern }) => value === match.keyCase?.value && pattern === match.keyCase.pattern
          ))
    )

  // One target lives in the fields below, where it can be edited. Several have
  // no fields to share, so they are held by id and saved as they were found.
  const picked = matches.filter((match) => pickedIds.includes(match.id))
  const several = picked.length > 1
  const selectedMatches = several ? picked : matches.filter(isFormTarget)

  const chooseMatches = (next: TargetMatch[]) => {
    setPickedIds(next.map((match) => match.id))
    if (next.length > 1) return
    const [match] = next
    setTargetConnId(match?.connId ?? '')
    setKeyPattern(match?.keyPattern ?? '')
    if (match?.keyField && match.keyCase) dependOn(match.keyField, [match.keyCase])
    else {
      setKeyDepends(false)
      setKeyCases([])
    }
    setTable(match?.table ?? '')
    setColumn(match?.column ?? '')
    setTargetTopic(match?.topic ?? '')
    setTargetSearchField(match?.field ?? '')
  }

  const toggleMatch = (match: TargetMatch) => {
    const rest = selectedMatches.filter((other) => other.id !== match.id)
    chooseMatches(rest.length < selectedMatches.length ? rest : [...rest, match])
  }

  const pickNamed = (name: string) => {
    if (targetKind === 'kafka') {
      setTargetTopic(name)
      return
    }
    setTable(name)
    setColumn('')
  }

  // The same field with one more value is the same link, so it learns the value
  // instead of standing next to a copy of itself.
  const saveNew = async (input: LinkInput) => {
    const saved = input.key_field ? links.find((link) => sameLink(link, input)) : undefined
    if (!saved) {
      await createLink(input)
      return 'Link created'
    }
    await updateLink(saved.id, { ...saved, key_cases: mergeKeyCases(saved.key_cases, input.key_cases) })
    return 'Link updated'
  }

  const handleSave = async (openAfter: boolean) => {
    if (invalid || !payload) {
      return
    }
    setSaving(true)
    try {
      if (editLink) {
        await updateLink(editLink.id, payload)
        pushToast({ tone: 'success', title: 'Link updated' })
      } else {
        pushToast({ tone: 'success', title: await saveNew(payload) })
      }
      onOpenChange(false)
      if (openAfter && previewLink && previewValue !== null) {
        openLinkTarget(previewLink, previewValue)
      }
    } catch (error) {
      pushToast({
        tone: 'error',
        title: isEdit ? 'Failed to update link' : 'Failed to create link',
        message: (error as Error).message,
      })
    } finally {
      setSaving(false)
    }
  }

  const saveSeveral = async () => {
    setSaving(true)
    let saved = 0
    try {
      for (const match of picked) {
        await saveNew(matchPayload(match))
        saved += 1
      }
      pushToast({ tone: 'success', title: `${saved} links saved` })
      onOpenChange(false)
    } catch (error) {
      // What was saved stays saved; the rest stays checked for another try.
      chooseMatches(picked.slice(saved))
      pushToast({
        tone: 'error',
        title: `Saved ${saved} of ${picked.length} links`,
        message: (error as Error).message,
      })
    } finally {
      setSaving(false)
    }
  }

  const insertIntoKey = (path: string) => {
    const input = keyInputRef.current
    const at = input?.selectionStart ?? keyPattern.length
    const end = input?.selectionEnd ?? at
    const next = `${keyPattern.slice(0, at)}{${path}}${keyPattern.slice(end)}`
    setKeyPattern(next)
    requestAnimationFrame(() => {
      input?.focus()
      const caret = at + path.length + 2
      input?.setSelectionRange(caret, caret)
    })
  }

  const fieldControl = (value: string, onChange: (next: string) => void, placeholder: string) =>
    sourceFieldOptions.length > 0 ? (
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-8 font-mono text-xs">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {sourceFieldOptions.map((option) => (
            <SelectItem key={option} value={option} className="font-mono text-xs">
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={inputClass}
      />
    )

  const searching = keySearch.state.status === 'running'
  // What Find starts from when the user began to write the key.
  const kindValue = subject?.siblings.find(({ path }) => path === keyField)?.value
  const typedKey = keyDepends ? (keyCases.find((item) => item.value === kindValue)?.pattern ?? '') : keyPattern
  const kindFields = subject?.siblings.filter((item) => item.text || isKindField(item.path)) ?? []
  const findButton = subject && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="ml-auto h-8 w-[4.75rem] shrink-0 gap-1.5 px-2.5 text-xs"
      title="Ask Redis which keys exist for the ids in these messages"
      onClick={() =>
        searching ? keySearch.stop() : void keySearch.start(typedKey, keyDepends ? keyField : undefined, applySearch)
      }
    >
      {!searching && <Search className="h-3.5 w-3.5" />}
      {searching ? 'Cancel' : 'Find'}
    </Button>
  )

  const lookingUp = valueSearch.state.status === 'running'
  const findColumnButton = sourceValue !== null && sourceValue !== '' && (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-8 w-[4.75rem] shrink-0 gap-1.5 px-2.5 text-xs"
      title="Look for this value in the indexed columns of the database"
      onClick={() => (lookingUp ? valueSearch.stop() : void valueSearch.start(targetConnId, entity, applyValueSearch))}
    >
      {!lookingUp && <Search className="h-3.5 w-3.5" />}
      {lookingUp ? 'Cancel' : 'Find'}
    </Button>
  )
  const valueSearchNote = valueSearchText(valueSearch.state, targetConnId)

  const scopeLabel = srcKind === 'redis' ? 'Key pattern' : srcKind === 'kafka' ? 'Topic' : 'Table'

  const fieldPickerButton = (kind: 'source' | 'key', label: string) =>
    sourceSample && (
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
        onClick={() => setTreeFor(kind)}
        aria-label={label}
        title={label}
      >
        {kind === 'source' ? <ListTree className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        {kind === 'source' ? 'Pick' : 'Field'}
      </Button>
    )

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-lg gap-5"
          // On a Redis key the value is chosen first: focusing the pattern would
          // select its text, which reads as a mistake. The effect below focuses
          // the choice once the open effect has set it.
          onOpenAutoFocus={(event) => {
            if (redisGuided) event.preventDefault()
          }}
        >
          <DialogHeader className="space-y-1">
            <DialogTitle>{isEdit ? 'Edit link' : 'Create link'}</DialogTitle>
            <p className="min-w-0 truncate font-mono text-xs text-muted-foreground">
              from <span className="text-foreground">{sourceConn?.name ?? srcConnId}</span>
              {!(isEdit || srcKind === 'redis') && <> / {initialScope}</>}
              {redisSource && redisGuided && <> / {redisSource.key}</>}
            </p>
          </DialogHeader>

          {/* One label column, one control column: the form reads as a sentence
              from top to bottom, and nothing in it grows. */}
          <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3">
            {(isEdit || srcKind === 'redis') && (
              <>
                <label className={labelClass}>{redisGuided ? 'Keys' : scopeLabel}</label>
                <input
                  value={scopeInput}
                  onChange={(event) => setScopeInput(event.target.value)}
                  placeholder="scope"
                  aria-label={redisGuided ? 'Keys' : scopeLabel}
                  className={inputClass}
                />
                {redisSource && redisGuided && (
                  <>
                    <span />
                    <p
                      className={cn(
                        '-mt-1.5 text-[11px]',
                        redisKeyMatchesPattern(effectiveScope, redisSource.key)
                          ? 'text-muted-foreground'
                          : 'text-amber-600 dark:text-amber-400'
                      )}
                    >
                      {redisKeyMatchesPattern(effectiveScope, redisSource.key)
                        ? 'Works on every key like this one, * matches any part'
                        : `Does not match ${redisSource.key}`}
                    </p>
                  </>
                )}
              </>
            )}
            {redisSource && redisGuided && (
              <>
                <span className={cn(labelClass, 'self-start pt-2')}>Value</span>
                <div ref={valueChoicesRef} className="min-w-0">
                  <RedisValueChoices
                    ctx={redisSource}
                    scope={effectiveScope}
                    extract={redisExtract}
                    onExtract={(next) => {
                      setRedisExtract(next)
                      // Text you clicked is narrowed to the field it was in.
                      if (next === 'selection') setSourceField(redisSource.clicked?.field ?? '')
                    }}
                    field={sourceField}
                    onField={setSourceField}
                    onPickJsonField={() => setTreeFor('source')}
                  />
                </div>
              </>
            )}
            {srcKind === 'redis' && !redisGuided && (
              <>
                <label className={labelClass}>Value from</label>
                <Select value={redisExtract} onValueChange={(value) => setRedisExtract(value as RedisExtract)}>
                  <SelectTrigger className="h-8 font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="value_field" className="font-mono text-xs">
                      value field (hash / JSON path)
                    </SelectItem>
                    <SelectItem value="key_capture" className="font-mono text-xs">
                      key capture (the * in the pattern)
                    </SelectItem>
                    <SelectItem value="string_value" className="font-mono text-xs">
                      whole string value
                    </SelectItem>
                    <SelectItem value="member" className="font-mono text-xs">
                      collection element (set/zset/list member, hash value)
                    </SelectItem>
                    <SelectItem value="selection" className="font-mono text-xs">
                      selected text (right-click a value)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </>
            )}
            {(needsSourceField || optionalSourceField) && !redisGuided && (
              <>
                <label className={labelClass}>
                  {srcKind === 'postgres' ? 'Column' : optionalSourceField ? 'Field, optional' : 'Field'}
                </label>
                {srcKind === 'kafka' ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="flex h-8 min-w-0 flex-1 items-center rounded-sm border border-border bg-background focus-within:border-foreground/30">
                      <input
                        value={sourceField}
                        onChange={(event) => setSourceField(event.target.value)}
                        placeholder="user.id"
                        aria-label="Field"
                        className="h-full min-w-0 flex-1 bg-transparent px-2 font-mono text-xs outline-none"
                      />
                      {sourceValue !== null && (
                        <span
                          className="max-w-[45%] shrink-0 truncate pr-2 font-mono text-xs text-muted-foreground"
                          title={sourceValue}
                        >
                          = {sourceValue}
                        </span>
                      )}
                    </div>
                    {fieldPickerButton('source', 'Pick the field from the message')}
                  </div>
                ) : (
                  fieldControl(
                    sourceField,
                    setSourceField,
                    srcKind === 'postgres' ? 'Pick a column' : 'Field name / JSON path'
                  )
                )}
              </>
            )}

            {matches.length > 0 && sourceValue !== null && (
              <>
                <span className={cn(labelClass, 'self-start pt-2')}>Found in</span>
                <TargetMatches
                  matches={matches}
                  value={sourceValue}
                  connections={connections}
                  isSelected={(match) => selectedMatches.some((other) => other.id === match.id)}
                  isLinked={isLinked}
                  onToggle={toggleMatch}
                />
              </>
            )}

            {!several && (
              <>
                <span className={labelClass}>To</span>
                <button
                  type="button"
                  onClick={() => setPickingTarget(true)}
                  className="flex h-8 min-w-0 items-center gap-2 rounded-sm border border-border bg-background px-2.5 text-left transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {targetConn ? (
                    <>
                      <ConnectionTypeIcon type={connectionKind(targetConn)} className="h-4 w-4 shrink-0" />
                      <span className="min-w-0 truncate text-sm text-foreground">{targetConn.name}</span>
                      {(targetConn.tags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className={cn(
                            'shrink-0 rounded-sm border px-1.5 text-[11px] leading-4',
                            getConnectionTagClass(tag)
                          )}
                        >
                          {tag}
                        </span>
                      ))}
                    </>
                  ) : (
                    <span className="text-sm text-muted-foreground">Choose a connection</span>
                  )}
                  <ChevronsUpDown className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </button>

                {targetKind === 'redis' && (
                  <>
                    {srcKind === 'kafka' && (
                      <>
                        <span className={labelClass}>Key</span>
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            role="group"
                            aria-label="How the key is chosen"
                            className="flex h-8 items-center gap-0.5 rounded-sm border border-border p-0.5"
                          >
                            {[false, true].map((depends) => (
                              <button
                                key={String(depends)}
                                type="button"
                                aria-pressed={keyDepends === depends}
                                onClick={() => {
                                  if (!depends) setKeyDepends(false)
                                  else
                                    dependOn(
                                      keyField || (subject && likelyKind(subject)?.path) || kindFields[0]?.path || ''
                                    )
                                }}
                                className={cn(
                                  'h-6 rounded-sm px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                                  keyDepends === depends
                                    ? 'bg-secondary text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                {depends ? 'Depends on a field' : 'Always the same'}
                              </button>
                            ))}
                          </div>
                          {findButton}
                        </div>
                      </>
                    )}
                    {keyDepends ? (
                      <>
                        <label className={labelClass} htmlFor="link-key-field">
                          Depends on
                        </label>
                        <input
                          id="link-key-field"
                          value={keyField}
                          onChange={(event) => {
                            const next = event.target.value
                            if (kindFields.some(({ path }) => path === next)) dependOn(next)
                            else setKeyField(next)
                          }}
                          list="link-key-fields"
                          placeholder="type"
                          className={inputClass}
                        />
                        <datalist id="link-key-fields">
                          {kindFields.map(({ path }) => (
                            <option key={path} value={path} />
                          ))}
                        </datalist>
                        <span className={cn(labelClass, 'self-start pt-2')}>Opens key</span>
                        <KeyCases cases={keyCases} onChange={setKeyCases} />
                      </>
                    ) : (
                      <>
                        {srcKind === 'kafka' ? <span /> : <label className={labelClass}>Key</label>}
                        <div className="flex min-w-0 items-center gap-2">
                          <input
                            ref={keyInputRef}
                            value={keyPattern}
                            onChange={(event) => setKeyPattern(event.target.value)}
                            placeholder="profile:*"
                            aria-label="Key"
                            className={inputClass}
                          />
                          {srcKind === 'kafka'
                            ? fieldPickerButton('key', 'Add a field of the message to the key')
                            : findButton}
                        </div>
                      </>
                    )}
                    <span />
                    <p className="-mt-1.5 text-[11px] text-muted-foreground" aria-live="polite">
                      {keySearchText(keySearch.state) ??
                        (keyDepends
                          ? '* is the id. {name} adds a field that stands next to it, like shop:{shop_id}:*'
                          : '* is the value of the field above')}
                    </p>
                    {!keyDepends && keySearch.state.status === 'done' && keySearch.state.own.length > 1 && (
                      <>
                        <span />
                        <p className="-mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                          Exist
                          {keySearch.state.own.map(({ pattern }) => (
                            <button
                              key={pattern}
                              type="button"
                              aria-pressed={pattern === keyPattern}
                              onClick={() => setKeyPattern(pattern)}
                              className={cn(
                                'min-w-0 truncate rounded-sm px-1.5 font-mono leading-5 text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                                pattern === keyPattern ? 'bg-muted' : 'bg-secondary'
                              )}
                            >
                              {pattern}
                            </button>
                          ))}
                        </p>
                      </>
                    )}
                  </>
                )}
                {targetKind === 'postgres' && (
                  <>
                    <label className={labelClass}>Table</label>
                    <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto] gap-2">
                      <input
                        value={table}
                        onChange={(event) => setTable(event.target.value)}
                        list="link-target-objects"
                        placeholder="public.users"
                        aria-label="Table"
                        className={inputClass}
                      />
                      <input
                        value={column}
                        onChange={(event) => setColumn(event.target.value)}
                        list="link-target-columns"
                        placeholder="column"
                        aria-label="Column"
                        className={inputClass}
                      />
                      {findColumnButton}
                    </div>
                    {valueSearchNote && (
                      <>
                        <span />
                        <p className="-mt-1.5 text-[11px] text-muted-foreground" aria-live="polite">
                          {valueSearchNote}
                        </p>
                      </>
                    )}
                  </>
                )}
                {targetKind === 'kafka' && (
                  <>
                    <label className={labelClass}>Topic</label>
                    <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
                      <input
                        value={targetTopic}
                        onChange={(event) => setTargetTopic(event.target.value)}
                        list="link-target-objects"
                        placeholder="example_topic"
                        aria-label="Topic"
                        className={inputClass}
                      />
                      <input
                        value={targetSearchField}
                        onChange={(event) => setTargetSearchField(event.target.value)}
                        placeholder="search field"
                        aria-label="Search field"
                        className={inputClass}
                      />
                    </div>
                  </>
                )}

                {namedObjects.length > 0 && !(targetKind === 'postgres' ? table : targetTopic) && (
                  <>
                    <span />
                    <p className="-mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                      By name
                      {namedObjects.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => pickNamed(name)}
                          className="min-w-0 truncate rounded-sm bg-secondary px-1.5 font-mono leading-5 text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        >
                          {name}
                        </button>
                      ))}
                    </p>
                  </>
                )}

                {previewLink && ((srcKind === 'kafka' && sourceSample) || redisGuided || sourceRow) && (
                  <>
                    <span className={labelClass}>Opens</span>
                    <span className="min-w-0 truncate font-mono text-xs">
                      {previewValue === null ? (
                        <span className="text-muted-foreground">
                          {redisGuided
                            ? 'this key gives no value that way'
                            : srcKind === 'postgres'
                              ? 'this row has no value in the column'
                              : keyDepends
                                ? `no key for ${kindValue ?? 'a message without this field'}`
                                : 'a field of the key is missing in this message'}
                        </span>
                      ) : (
                        linkTargetLabel(previewLink, previewValue)
                      )}
                    </span>
                  </>
                )}
              </>
            )}
          </div>
          <datalist id="link-target-objects">
            {objects.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <datalist id="link-target-columns">
            {columns.map(({ name }) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {several ? (
              <Button type="button" size="sm" disabled={sourceInvalid} onClick={() => void saveSeveral()}>
                Save {picked.length} links
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant={previewValue !== null ? 'outline' : 'default'}
                  disabled={invalid}
                  onClick={() => void handleSave(false)}
                >
                  Save
                </Button>
                {previewValue !== null && (
                  <Button type="button" size="sm" disabled={invalid} onClick={() => void handleSave(true)}>
                    Save & open
                  </Button>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <JsonFieldPickerDialog
        open={treeFor !== null}
        onOpenChange={(next) => {
          if (!next) setTreeFor(null)
        }}
        messages={sampleRows}
        onUseField={(path) => (treeFor === 'key' ? insertIntoKey(path) : setSourceField(path))}
      />
      <ConnectionPickerDialog
        open={pickingTarget}
        onOpenChange={setPickingTarget}
        title="Link to"
        connections={targetOptions}
        value={targetConnId}
        onChange={chooseTarget}
      />
    </>
  )
}
