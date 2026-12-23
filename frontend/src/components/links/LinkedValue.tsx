import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface MenuPoint {
  x: number
  y: number
}

interface LinkedValueProps {
  /** Where the links of this value lead, one per line. */
  hint: string
  onFollow: (at: MenuPoint) => void
  className?: string
  children: ReactNode
}

/**
 * A value that a saved link starts from. It reads as a link, so nobody has to
 * right-click to find out that there is one. A span, not a button: a button
 * does not wrap, and the value may be long.
 */
export function LinkedValue({ hint, onFollow, className, children }: LinkedValueProps) {
  const onClick = (event: MouseEvent) => {
    event.stopPropagation()
    // The end of a drag that selects the text to copy is a click as well.
    if (window.getSelection()?.toString()) return
    onFollow({ x: event.clientX, y: event.clientY })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return
    event.stopPropagation()
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    onFollow({ x: left, y: bottom })
  }
  return (
    <span
      role="link"
      tabIndex={0}
      title={hint}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(
        'cursor-pointer rounded-sm underline decoration-amber-500/80 decoration-dotted underline-offset-[3px] outline-none transition-colors hover:text-amber-600 hover:decoration-current hover:decoration-solid focus-visible:ring-1 focus-visible:ring-ring dark:hover:text-amber-400',
        className
      )}
    >
      {children}
    </span>
  )
}
