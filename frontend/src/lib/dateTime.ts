// Local wall-clock time with millisecond precision, the precision of a Kafka
// record timestamp. The canonical form is "YYYY-MM-DDTHH:mm:ss.SSS" with no
// zone: `new Date()` reads it as local time, the same way it reads the shorter
// "YYYY-MM-DDTHH:mm" a native datetime-local input used to produce.

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

export function formatLocalDateTime(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  )
}

// What the text field shows: the canonical form with a space for readability.
export function displayLocalDateTime(value: string): string {
  return value.replace('T', ' ')
}

const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i

// parseDateTimeText turns typed or pasted text into the canonical form.
// '' means empty, null means the text is not a valid time.
//
// Accepted: a date, optionally with hh:mm, :ss and up to 3 fractional digits,
// separated by a space or T. A trailing Z or ±hh:mm makes it an absolute time,
// so a timestamp copied from the message table lands on the same instant in
// local time. 13 digits are epoch milliseconds, the form payloads carry.
// More than 3 fractional digits are refused: Kafka has nothing finer than ms.
export function parseDateTimeText(text: string): string | '' | null {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  if (/^\d{13}$/.test(trimmed)) return formatLocalDateTime(new Date(Number(trimmed)))

  const match = DATE_TIME.exec(trimmed)
  if (!match) return null
  const [, y, mo, d, h = '0', mi = '0', s = '0', frac = '0', zone] = match
  const parts = [Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), Number(frac.padEnd(3, '0'))] as const

  // Built in UTC first so field overflow (Feb 30, hour 25) can be detected by
  // reading the fields back, without the local zone's DST gaps in the way.
  const utc = new Date(Date.UTC(...parts))
  const fields = [utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds()]
  if (fields.some((value, at) => value !== parts[at])) return null

  if (!zone) return formatLocalDateTime(new Date(...parts))
  if (zone.toUpperCase() === 'Z') return formatLocalDateTime(utc)
  const sign = zone[0] === '-' ? -1 : 1
  const digits = zone.slice(1).replace(':', '')
  const offsetMinutes = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)))
  return formatLocalDateTime(new Date(utc.getTime() - offsetMinutes * 60_000))
}
