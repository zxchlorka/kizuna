import { describe, expect, it } from 'vitest'
import { formatJson } from '@/lib/json'
import { jsonSpans } from '@/lib/jsonSpans'

const tagged = (text: string) => jsonSpans(formatJson(text) ?? text).filter((span) => span.path)

describe('jsonSpans', () => {
  it('keeps the text exactly', () => {
    const text = formatJson('{"a":[1,{"b":"x\\"y"}],"c":null,"d":true}') ?? ''
    expect(jsonSpans(text).map((span) => span.text).join('')).toBe(text)
  })

  it('tags keys and scalar values with the value path', () => {
    const spans = tagged('{"order":{"id":1019},"user":{"id":1019}}')
    expect(spans.map((span) => [span.role, span.path, span.value])).toEqual([
      ['key', 'order', undefined],
      ['key', 'order.id', undefined],
      ['value', 'order.id', '1019'],
      ['key', 'user', undefined],
      ['key', 'user.id', undefined],
      ['value', 'user.id', '1019'],
    ])
  })

  it('gives array elements the [] path and their own value', () => {
    const values = tagged('{"items":[{"id":7},{"id":9}]}').filter((span) => span.role === 'value')
    expect(values.map((span) => [span.path, span.value])).toEqual([
      ['items[].id', '7'],
      ['items[].id', '9'],
    ])
  })

  it('says which element of each array a value is in', () => {
    const at = (text: string) => tagged(text).filter((span) => span.role === 'value').map((span) => span.at)
    expect(at('{"a":[null,{"b":[1,2]},{"b":[3]}],"c":4}')).toEqual([[1, 0], [1, 1], [2, 0], undefined])
  })

  it('tells a dotted key from a nested one', () => {
    const paths = tagged('{"user.id":1,"user":{"id":2}}').filter((span) => span.role === 'value').map((span) => span.path)
    expect(paths).toEqual(['["user.id"]', 'user.id'])
  })

  it('unescapes strings and keeps big numbers as written', () => {
    const values = tagged('{"s":"a\\"b","n":9007199254740993,"f":false}').filter((span) => span.role === 'value')
    expect(values.map((span) => span.value)).toEqual(['a"b', '9007199254740993', 'false'])
  })

  it('does not tag null', () => {
    expect(tagged('{"x":null}').filter((span) => span.role === 'value')).toEqual([])
  })
})
