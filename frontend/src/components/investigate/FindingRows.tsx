import { useMemo } from 'react'
import { SqlResultCell } from '@/components/SqlConsole/SqlResultCell'
import { TypeBadge } from '@/components/TypeBadge'
import { formatJson } from '@/lib/json'
import { placeKey, type LinkPlace } from '@/lib/investigate'
import type { Finding } from '@/stores/investigation'

interface FindingRowsProps {
  finding: Finding
  /** Other ids of the same table, by column: a click goes on from them. */
  ids: Map<string, LinkPlace>
  onInvestigate: (place: LinkPlace, value: string) => void
}

/** The rows of a table or the elements of a Redis key. */
export function FindingRows({ finding, ids, onInvestigate }: FindingRowsProps) {
  const { place, columns, rows } = finding
  // A string key is one value, so it needs no table around it.
  const text = useMemo(() => {
    if (place.kind !== 'redis' || columns.length !== 1 || rows.length !== 1) return null
    const value = String(rows[0][columns[0].name] ?? '')
    return formatJson(value) ?? value
  }, [place.kind, columns, rows])

  if (text !== null) {
    return <pre className="whitespace-pre-wrap break-all p-4 font-mono text-xs leading-relaxed">{text}</pre>
  }
  return (
    <table className="min-w-full border-collapse text-sm">
      <thead className="sticky top-0 z-10 bg-background">
        <tr>
          {columns.map((column) => (
            <th
              key={column.name}
              className="border-b border-r border-border px-3 py-2 text-left font-mono text-[11px] font-normal text-muted-foreground last:border-r-0"
            >
              <span className="flex items-center gap-1">
                <span className={column.name === place.field ? 'text-foreground' : undefined}>{column.name}</span>
                <TypeBadge typeName={column.data_type} />
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} className="odd:bg-muted/10">
            {columns.map((column) => {
              const next = ids.get(column.name)
              const value = row[column.name]
              return (
                <td
                  key={column.name}
                  className="max-w-[28rem] border-b border-r border-border/70 px-3 py-2 align-top font-mono text-xs last:border-r-0"
                >
                  <SqlResultCell
                    key={`${placeKey(place)}-${index}`}
                    value={value}
                    columnName={column.name}
                    columnType={column.data_type}
                    linkHint={next && `Investigate ${column.name} = ${String(value)}`}
                    onFollowLinks={next && (() => onInvestigate(next, String(value)))}
                  />
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
