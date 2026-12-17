import { displayLocalDateTime, formatLocalDateTime } from '@/lib/dateTime'
import { conditionTarget, type KafkaDirection, type KafkaMatchCondition, type KafkaMatchMode, type KafkaSeek } from '@/stores/kafka'

// One line that says what a search or filter tests, in the words of the
// filter dialog, so the reader can tell two tabs' searches apart without
// opening the dialog. Expects conditions already passed through activeConditions.
export function describeConditions(conditions: KafkaMatchCondition[], mode: KafkaMatchMode): string {
  return conditions
    .map((condition, index) => {
      const joiner = index === 0 ? '' : `${condition.join ?? mode} `
      return joiner + describeCondition(condition)
    })
    .join(' ')
}

function describeCondition(condition: KafkaMatchCondition): string {
  const target = conditionTarget(condition)
  const subject = target === 'key' ? 'key' : target === 'header' ? `header ${condition.field}` : condition.field
  const value = JSON.stringify(condition.value)
  switch (condition.op) {
    case 'eq':
      return `${subject} equals ${value}`
    case 'not_eq':
      return `${subject} not equals ${value}`
    case 'contains':
      return `${subject} contains ${value}`
    case 'not_contains':
      return `${subject} not contains ${value}`
    case 'exists':
      return target === 'value' ? `has ${subject}` : `${subject} is set`
    case 'missing':
      return target === 'value' ? `no ${subject}` : `${subject} is unset`
  }
}

// Which part of the log is read: partition, range and order. These come from
// the toolbar, which is the one place they are set.
export function describeScope(partition: number | null, seek: KafkaSeek, direction: KafkaDirection): string {
  const where = partition === null ? 'all partitions' : `partition ${partition}`
  const from = describeBound(seek.offset, seek.timestamp)
  const to = describeBound(seek.toOffset ?? '', seek.toTimestamp ?? '')
  const range = [from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(' ') || 'whole topic'
  return `${where} · ${range} · ${direction === 'oldest' ? 'oldest first' : 'newest first'}`
}

function describeBound(offset: string, timestamp: string): string {
  if (offset !== '') return `offset ${offset}`
  const at = Date.parse(timestamp)
  return timestamp !== '' && !Number.isNaN(at) ? displayLocalDateTime(formatLocalDateTime(new Date(at))) : ''
}
