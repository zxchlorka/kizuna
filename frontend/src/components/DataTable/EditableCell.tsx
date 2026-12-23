import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { Expand, Pencil } from 'lucide-react'
import { isLossyNumber } from '@/lib/json'
import { cn } from '@/lib/utils'
import type { ColumnMeta } from '@/types/api'
import { LinkedValue, type MenuPoint } from '@/components/links/LinkedValue'
import { FkLinkCell } from '@/components/DataTable/FkLinkCell'
import { LargeValueModal } from '@/components/DataTable/LargeValueModal'
import { TableCheckbox } from '@/components/DataTable/TableCheckbox'

interface EditableCellProps {
  value: unknown
  colMeta: ColumnMeta
  editMode: boolean
  dirty: boolean
  rowDeleted: boolean
  onChange: (newValue: unknown) => void
  onNavigateToFk?: (colMeta: ColumnMeta, value: unknown) => void
  /** Set when saved links start from this column: where they lead, and the way there. */
  linkHint?: string
  onFollowLinks?: (at: MenuPoint) => void
}

const TIMESTAMP_TYPES = new Set(['timestamp', 'timestamptz', 'date', 'time', 'timetz'])
const BOOL_TYPES = new Set(['bool', 'boolean'])
const JSON_TYPES = new Set(['json', 'jsonb'])
const INTEGER_TYPES = new Set(['int2', 'int4', 'int8', 'integer', 'bigint'])
const NUMERIC_TYPES = new Set(['numeric', 'float4', 'float8', 'decimal'])
const UUID_TYPES = new Set(['uuid'])
const TEXT_TYPES = new Set(['text', 'varchar', 'bpchar', 'char'])
const LARGE_VALUE_LENGTH = 120
const PREVIEW_CHAR_LIMIT = 240
const PREVIEW_MAX_WIDTH_CLASS = 'max-w-[32rem]'

function formatTimestamp(value: unknown): string {
  try {
    if (!(typeof value === 'string' || typeof value === 'number' || value instanceof Date)) {
      return String(value)
    }
    const d = new Date(value)
    if (Number.isNaN(d.getTime())) return String(value)
    const pad = (n: number) => String(n).padStart(2, '0')
    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    )
  } catch {
    return String(value)
  }
}

function toInputValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value, null, 2)
  return String(value)
}

function toPreviewString(value: unknown, isJson: boolean): string {
  if (value === null || value === undefined) return 'NULL'

  if (isJson) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      return trimmed === '' ? 'Empty' : trimmed.replace(/\s+/g, ' ')
    }
    try {
      const serialized = JSON.stringify(value)
      return serialized === undefined ? 'Empty' : serialized
    } catch {
      return String(value)
    }
  }

  const raw = String(value)
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  return collapsed === '' ? 'Empty' : collapsed
}

function clampPreviewString(value: string): string {
  if (value.length <= PREVIEW_CHAR_LIMIT) {
    return value
  }

  return `${value.slice(0, PREVIEW_CHAR_LIMIT - 1)}…`
}

function parseValue(raw: string, dataType: string, nullable: boolean): { value?: unknown; error?: string } {
  const dt = dataType.toLowerCase()
  const trimmed = raw.trim()

  if (trimmed === '') {
    if (TEXT_TYPES.has(dt)) {
      return { value: '' }
    }
    if (nullable) {
      return { error: 'Use Set NULL to clear this value' }
    }
    return { error: 'Value is required for this column' }
  }

  if (INTEGER_TYPES.has(dt)) {
    if (!/^[+-]?\d+$/.test(trimmed)) return { error: 'Integer expected' }
    // A bigint past 2^53 has no exact JS number. Send the digits instead and
    // let the backend parse them (coerceInt takes a string via ParseInt), so a
    // hand-typed id is stored as typed rather than rounded.
    return { value: isLossyNumber(trimmed) ? trimmed : Number(trimmed) }
  }

  if (NUMERIC_TYPES.has(dt)) {
    if (Number.isNaN(Number(trimmed))) return { error: 'Numeric value expected' }
    // numeric/decimal are arbitrary precision in Postgres; a double is not.
    // Digits that no JS number can hold travel as text, same as a large bigint.
    return { value: isLossyNumber(trimmed) ? trimmed : Number(trimmed) }
  }

  if (BOOL_TYPES.has(dt)) {
    if (trimmed !== 'true' && trimmed !== 'false') return { error: 'Boolean expected (true/false)' }
    return { value: trimmed === 'true' }
  }

  if (UUID_TYPES.has(dt)) {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    if (!uuidRe.test(trimmed)) return { error: 'Valid UUID expected' }
    return { value: trimmed }
  }

  if (JSON_TYPES.has(dt)) {
    try {
      // Validation only — the document is stored as the typed text so that any
      // int64 inside it is written exactly (see LargeValueModal.handleSave).
      JSON.parse(raw)
    } catch {
      return { error: 'Invalid JSON' }
    }
    return { value: raw }
  }

  return { value: raw }
}

export function EditableCell({
  value,
  colMeta,
  editMode,
  dirty,
  rowDeleted,
  onChange,
  onNavigateToFk,
  linkHint,
  onFollowLinks,
}: EditableCellProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [inputValue, setInputValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [largeEditorOpen, setLargeEditorOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const skipBlurCommitRef = useRef(false)

  const dataType = colMeta.data_type.toLowerCase()
  const isBool = BOOL_TYPES.has(dataType)
  const isTimestamp = TIMESTAMP_TYPES.has(dataType)
  const isJson = JSON_TYPES.has(dataType)
  const isInteger = INTEGER_TYPES.has(dataType)
  const isNumeric = NUMERIC_TYPES.has(dataType)
  const canEdit = colMeta.editable !== false

  const textValue = useMemo(() => toInputValue(value), [value])
  const fullPreviewValue = useMemo(() => toPreviewString(value, isJson), [value, isJson])
  const previewValue = useMemo(() => clampPreviewString(fullPreviewValue), [fullPreviewValue])
  const largeValue = typeof textValue === 'string' && (textValue.length > LARGE_VALUE_LENGTH || textValue.includes('\n'))
  const fkHint = colMeta.is_fk && colMeta.fk_table
    ? `FK -> ${colMeta.fk_table}${colMeta.fk_column ? `.${colMeta.fk_column}` : ''}`
    : null

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus()
      if (inputRef.current instanceof HTMLInputElement) {
        inputRef.current.select()
      }
    }
  }, [isEditing])

  useEffect(() => {
    if (!editMode) {
      setIsEditing(false)
      setError(null)
    }
  }, [editMode])

  const startEdit = () => {
    if (!editMode || rowDeleted || isBool || !canEdit) return
    setInputValue(textValue)
    setError(null)
    setIsEditing(true)
  }

  const cancelEdit = () => {
    setIsEditing(false)
    setError(null)
  }

  const commitEdit = () => {
    const parsed = parseValue(inputValue, dataType, colMeta.nullable)
    if (parsed.error) {
      setError(parsed.error)
      return
    }
    onChange(parsed.value)
    setIsEditing(false)
    setError(null)
  }

  const setNull = () => {
    if (!colMeta.nullable) {
      setError('Column is not nullable')
      return
    }
    onChange(null)
    setIsEditing(false)
    setError(null)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancelEdit()
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      commitEdit()
    }
  }

  const handleEditorBlur = () => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false
      return
    }
    commitEdit()
  }

  const onBoolChange = (checked: boolean) => {
    if (!editMode || rowDeleted) return
    onChange(checked)
  }

  const cellClasses = cn(
    'relative flex h-full items-center overflow-hidden px-2 py-1 text-xs',
    rowDeleted && 'opacity-50 line-through',
    dirty && 'bg-amber-500/10',
    error && 'ring-1 ring-destructive'
  )

  if (isEditing) {
    const multiline = isJson || largeValue
    return (
      <div className="relative h-full w-full p-1">
        {multiline ? (
          <textarea
            ref={inputRef as RefObject<HTMLTextAreaElement>}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value)
              setError(null)
            }}
            onKeyDown={handleKeyDown}
            onBlur={handleEditorBlur}
            rows={3}
            className="h-full min-h-[34px] w-full resize-none rounded border border-ring/40 bg-background px-2 py-1 text-xs font-mono outline-none ring-ring/20 focus:ring-2"
          />
        ) : (
          <input
            ref={inputRef as RefObject<HTMLInputElement>}
            type={isInteger || isNumeric ? 'text' : 'text'}
            value={inputValue}
            onChange={(e) => {
              setInputValue(e.target.value)
              setError(null)
            }}
            onKeyDown={handleKeyDown}
            onBlur={handleEditorBlur}
            className="h-full w-full rounded border border-ring/40 bg-background px-2 py-1 text-xs outline-none ring-ring/20 focus:ring-2"
          />
        )}

        <div className="absolute bottom-1 right-1 flex items-center gap-1">
          {colMeta.nullable && (
            <button
              type="button"
              className="rounded border border-border bg-background px-1 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
              onMouseDown={() => {
                skipBlurCommitRef.current = true
              }}
              onClick={setNull}
            >
              NULL
            </button>
          )}
          <button
            type="button"
            className="rounded border border-border bg-background px-1 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            onMouseDown={() => {
              skipBlurCommitRef.current = true
            }}
            onClick={commitEdit}
          >
            Save
          </button>
          <button
            type="button"
            className="rounded border border-border bg-background px-1 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            onMouseDown={() => {
              skipBlurCommitRef.current = true
            }}
            onClick={cancelEdit}
          >
            Cancel
          </button>
        </div>
        {error && <div className="absolute left-1 top-1 text-[11px] text-destructive">{error}</div>}
      </div>
    )
  }

  if (value === null || value === undefined) {
    return (
      <div className={cellClasses} onDoubleClick={startEdit} title={fkHint ?? undefined}>
        <span className="font-mono text-xs text-muted-foreground">NULL</span>
        {editMode && !rowDeleted && canEdit && (
          <button
            type="button"
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={startEdit}
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </div>
    )
  }

  if (isBool) {
    return (
      <div className={cn(cellClasses, 'justify-center px-0')}>
        <TableCheckbox
          checked={Boolean(value)}
          disabled={!editMode || rowDeleted || !canEdit}
          onChange={onBoolChange}
        />
      </div>
    )
  }

  const openLargeEditor = () => {
    if (rowDeleted) return
    setLargeEditorOpen(true)
  }

  const combinedTitle = fkHint ? `${fullPreviewValue}\n${fkHint}` : fullPreviewValue
  const shown = isTimestamp ? formatTimestamp(value) : previewValue
  // While editing, a click belongs to the editor.
  const content =
    linkHint && onFollowLinks && !editMode && !isJson ? (
      <LinkedValue hint={linkHint} onFollow={onFollowLinks}>
        {shown}
      </LinkedValue>
    ) : (
      shown
    )
  const canNavigateToFk = Boolean(onNavigateToFk && colMeta.is_fk && colMeta.fk_table && colMeta.fk_column)

  return (
    <>
      <div className={cellClasses} onDoubleClick={startEdit}>
        {canNavigateToFk ? (
          <FkLinkCell
            value={value}
            colMeta={colMeta}
            previewValue={shown}
            title={combinedTitle}
            onNavigate={onNavigateToFk!}
          >
            {content}
          </FkLinkCell>
        ) : (
          <div
            className={cn(
              'block min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap',
              PREVIEW_MAX_WIDTH_CLASS,
              (isTimestamp || isJson) && 'font-mono',
              previewValue === 'Empty' && 'italic text-muted-foreground'
            )}
            title={combinedTitle}
          >
            {content}
          </div>
        )}

        {(isJson || largeValue) && (
          <button
            type="button"
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation()
              openLargeEditor()
            }}
            title="Open large editor"
          >
            <Expand className="h-3.5 w-3.5" />
          </button>
        )}

        {editMode && !rowDeleted && canEdit && !isJson && !largeValue && (
          <button
            type="button"
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={(e) => {
              e.stopPropagation()
              startEdit()
            }}
            title="Edit value"
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </div>

      <LargeValueModal
        open={largeEditorOpen}
        title={`${colMeta.name} (${colMeta.data_type})`}
        initialValue={value}
        isJson={isJson}
        nullable={colMeta.nullable}
        readOnly={!editMode || rowDeleted || !canEdit}
        onClose={() => setLargeEditorOpen(false)}
        onSave={(newValue) => {
          if (!editMode || rowDeleted || !canEdit) return
          onChange(newValue)
        }}
        onSetNull={() => {
          if (!editMode || rowDeleted || !colMeta.nullable || !canEdit) return
          onChange(null)
        }}
      />
    </>
  )
}
