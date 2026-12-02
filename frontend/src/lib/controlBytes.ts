// Control characters other than tab, line feed and carriage return. A text
// value carries them when it is binary that happens to be valid UTF-8, such as
// a schema registry header or protobuf field tags.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g

/** Splits text into plain runs and the code points of its control characters. */
export function splitControlBytes(text: string): Array<string | number> {
  const parts: Array<string | number> = []
  let last = 0
  for (const match of text.matchAll(CONTROL)) {
    if (match.index > last) parts.push(text.slice(last, match.index))
    parts.push(match[0].charCodeAt(0))
    last = match.index + 1
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}
