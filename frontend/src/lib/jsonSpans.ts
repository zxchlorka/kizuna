import { formatPath, type PathSegment } from '@/lib/jsonPaths'

/**
 * One piece of formatted JSON text. Keys and scalar values carry the path of
 * the value they belong to, so a click on either can tell which field it hit.
 * Two fields with the same value stay apart: the path comes from the position
 * in the document, never from searching for the text.
 */
export interface JsonSpan {
  text: string
  path?: string
  role?: 'key' | 'value'
  /** Scalar value as the link should use it: strings unescaped, numbers as written. */
  value?: string
  /** Which element of each array on the path, outermost first. Absent outside arrays. */
  at?: number[]
}

interface Frame {
  kind: 'object' | 'array'
  key: string
  expectingKey: boolean
  index: number
}

const NUMBER_CHAR = /[-+.eE0-9]/
const LETTER = /[a-z]/

/**
 * jsonSpans splits text produced by formatJson into spans. Joining the spans'
 * text gives the input back. The scan works on the text itself: numbers never
 * pass through Number, so an id above 2^53 keeps every digit.
 */
export function jsonSpans(text: string): JsonSpan[] {
  const spans: JsonSpan[] = []
  const frames: Frame[] = []
  let plain = ''

  const flush = () => {
    if (plain !== '') {
      spans.push({ text: plain })
      plain = ''
    }
  }
  const currentPath = () =>
    formatPath(frames.map((frame): PathSegment => (frame.kind === 'object' ? { type: 'key', key: frame.key } : { type: 'index' })))
  const currentElements = () => {
    const at = frames.flatMap((frame) => (frame.kind === 'array' ? [frame.index] : []))
    return at.length > 0 ? { at } : {}
  }
  const emitValue = (token: string, value: string | undefined) => {
    if (value === undefined || frames.length === 0) {
      plain += token
      return
    }
    flush()
    spans.push({ text: token, path: currentPath(), role: 'value', value, ...currentElements() })
  }

  let i = 0
  while (i < text.length) {
    const c = text[i]
    const top = frames[frames.length - 1]

    if (c === '"') {
      let end = i + 1
      while (end < text.length && text[end] !== '"') {
        end += text[end] === '\\' ? 2 : 1
      }
      const token = text.slice(i, end + 1)
      const decoded = JSON.parse(token) as string
      if (top?.kind === 'object' && top.expectingKey) {
        top.key = decoded
        top.expectingKey = false
        flush()
        spans.push({ text: token, path: currentPath(), role: 'key', ...currentElements() })
      } else {
        emitValue(token, decoded)
      }
      i = end + 1
      continue
    }

    if (NUMBER_CHAR.test(c) || LETTER.test(c)) {
      const pattern = NUMBER_CHAR.test(c) ? NUMBER_CHAR : LETTER
      let end = i
      while (end < text.length && pattern.test(text[end])) end++
      const token = text.slice(i, end)
      emitValue(token, token === 'null' ? undefined : token)
      i = end
      continue
    }

    if (c === '{' || c === '[') {
      frames.push({ kind: c === '{' ? 'object' : 'array', key: '', expectingKey: c === '{', index: 0 })
    } else if (c === '}' || c === ']') {
      frames.pop()
    } else if (c === ',' && top) {
      if (top.kind === 'object') top.expectingKey = true
      else top.index++
    }
    plain += c
    i++
  }
  flush()
  return spans
}
