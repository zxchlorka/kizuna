import { describe, expect, it } from 'vitest'
import { describeConditions, describeScope } from './kafkaSearchSummary'

describe('describeConditions', () => {
  it('names the target, the operator and the value, joined as the dialog joins them', () => {
    expect(
      describeConditions(
        [
          { target: 'key', field: '', op: 'eq', value: 'order-17' },
          { field: 'user.id', op: 'contains', value: '42', join: 'or' },
          { target: 'header', field: 'tenant', op: 'exists', value: '' },
        ],
        'and'
      )
    ).toBe('key equals "order-17" or user.id contains "42" and header tenant is set')
  })

  it('words presence checks on the payload as field tests', () => {
    expect(describeConditions([{ field: 'meta.trace', op: 'missing', value: '' }], 'and')).toBe('no meta.trace')
  })
})

describe('describeScope', () => {
  it('says which part of the log is read and in what order', () => {
    expect(describeScope(null, { offset: '', timestamp: '' }, 'newest')).toBe('all partitions · whole topic · newest first')
    expect(describeScope(3, { offset: '120', timestamp: '' }, 'oldest')).toBe('partition 3 · from offset 120 · oldest first')
    expect(describeScope(null, { offset: '', timestamp: '', toOffset: '900' }, 'newest')).toBe(
      'all partitions · to offset 900 · newest first'
    )
    expect(
      describeScope(null, { offset: '', timestamp: '2026-03-01T12:05:07.042Z', toOffset: '900', toTimestamp: '' }, 'oldest')
    ).toMatch(/^all partitions · from 2026-03-0\d \d\d:\d\d:07\.042 to offset 900 · oldest first$/)
  })
})
