import { describe, expect, it } from 'vitest'
import { formatLocalDateTime, parseDateTimeText } from './dateTime'

describe('parseDateTimeText', () => {
  it.each([
    ['', ''],
    ['   ', ''],
    ['2026-03-01', '2026-03-01T00:00:00.000'],
    ['2026-03-01 12:05', '2026-03-01T12:05:00.000'],
    ['2026-03-01T12:05:07', '2026-03-01T12:05:07.000'],
    ['2026-03-01 12:05:07.4', '2026-03-01T12:05:07.400'],
    ['2026-03-01 12:05:07.042', '2026-03-01T12:05:07.042'],
  ])('reads %j as local time', (text, expected) => {
    expect(parseDateTimeText(text)).toBe(expected)
  })

  it.each([
    ['2026-02-30'],
    ['2026-03-01 24:00'],
    ['2026-03-01 12:60'],
    ['2026-03-01 12:05:07.0421'],
    ['yesterday'],
    ['12345'],
  ])('refuses %j', (text) => {
    expect(parseDateTimeText(text)).toBeNull()
  })

  it('converts a zoned timestamp to the same instant in local time', () => {
    const local = parseDateTimeText('2026-03-01T12:05:07.042Z')
    expect(new Date(local as string).toISOString()).toBe('2026-03-01T12:05:07.042Z')

    const offset = parseDateTimeText('2026-03-01T15:05:07+03:00')
    expect(new Date(offset as string).toISOString()).toBe('2026-03-01T12:05:07.000Z')
  })

  it('reads 13 digits as epoch milliseconds', () => {
    const epoch = Date.UTC(2026, 2, 1, 12, 5, 7, 42)
    expect(parseDateTimeText(String(epoch))).toBe(formatLocalDateTime(new Date(epoch)))
  })
})
