import { describe, expect, it } from 'vitest'
import { daysLeft, remainingShare, timeAgo } from '@/lib/trashTime'

const now = new Date('2026-03-01T12:00:00Z')
const at = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString()
const HOUR = 3_600_000
const DAY = 24 * HOUR

describe('trash time', () => {
  it.each([
    ['29.2 days left rounds up', at(29.2 * DAY), 30],
    ['a few hours left is one day', at(3 * HOUR), 1],
    ['expired is zero', at(-HOUR), 0],
  ])('daysLeft: %s', (_name, purgeAt, want) => {
    expect(daysLeft(purgeAt, now)).toBe(want)
  })

  it.each([
    [at(-20_000), 'just now'],
    [at(-5 * 60_000), '5 min ago'],
    [at(-3 * HOUR), '3 h ago'],
    [at(-1 * DAY), 'yesterday'],
    [at(-4 * DAY), '4 days ago'],
  ])('timeAgo(%s) = %s', (iso, want) => {
    expect(timeAgo(iso, now)).toBe(want)
  })

  it('remainingShare runs from 1 at the delete to 0 at the purge', () => {
    expect(remainingShare(at(0), at(30 * DAY), now)).toBe(1)
    expect(remainingShare(at(-15 * DAY), at(15 * DAY), now)).toBeCloseTo(0.5)
    expect(remainingShare(at(-31 * DAY), at(-DAY), now)).toBe(0)
  })
})
