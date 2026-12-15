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

// Which part of the log is read: partition, starting point and direction.
// These come from the toolbar, which is the one place they are set.
export function describeScope(partition: number | null, seek: KafkaSeek, direction: KafkaDirection): string {
  const where = partition === null ? 'all partitions' : `partition ${partition}`
  const at = Date.parse(seek.timestamp)
  const from =
    seek.offset !== ''
      ? `from offset ${seek.offset}`
      : seek.timestamp !== '' && !Number.isNaN(at)
        ? `from ${displayLocalDateTime(formatLocalDateTime(new Date(at)))}`
        : direction === 'oldest'
          ? 'from the oldest'
          : 'from the newest'
  return `${where} · ${from} · ${direction === 'oldest' ? 'oldest first' : 'newest first'}`
}
