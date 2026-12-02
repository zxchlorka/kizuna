import { Fragment } from 'react'
import { splitControlBytes } from '@/lib/controlBytes'

/**
 * Text with each control character drawn as a red hex chip, the way it would
 * otherwise render as nothing or as a missing-glyph box. The hex comes from a
 * pseudo-element, so a selection copied by hand does not pick up the labels;
 * the Copy button copies the value itself.
 */
export function ControlBytesText({ text }: { text: string }) {
  return splitControlBytes(text).map((part, i) =>
    typeof part === 'string' ? (
      <Fragment key={i}>{part}</Fragment>
    ) : (
      <span
        key={i}
        title={`Control byte 0x${hex(part)}`}
        data-hex={hex(part)}
        className="mx-px inline-block rounded-[2px] bg-red-500/15 px-0.5 align-baseline text-[0.85em] leading-none text-red-600 ring-1 ring-inset ring-red-500/30 before:content-[attr(data-hex)] dark:text-red-300"
      />
    )
  )
}

function hex(code: number): string {
  return code.toString(16).toUpperCase().padStart(2, '0')
}
