import { describe, expect, it } from 'vitest'
import { splitControlBytes } from '@/lib/controlBytes'

describe('splitControlBytes', () => {
  it.each([
    ['plain text', 'hello', ['hello']],
    ['keeps tab, line feed and carriage return', 'a\tb\r\nc', ['a\tb\r\nc']],
    ['registry header before a protobuf body', '\x00\x00\x00\x00\x07\x00\n$id', [0, 0, 0, 0, 7, 0, '\n$id']],
    ['DEL and C1 controls', 'a\x7fb\x85', ['a', 0x7f, 'b', 0x85]],
    ['empty', '', []],
  ])('%s', (_name, text, want) => {
    expect(splitControlBytes(text)).toEqual(want)
  })
})
