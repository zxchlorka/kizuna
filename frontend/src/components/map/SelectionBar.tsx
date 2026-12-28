import { useEffect } from 'react'
import { Button } from '@/components/ui/button'

interface SelectionBarProps {
  text: string
  onShow: () => void
  onClear: () => void
}

/** What is picked with Shift, and what can be done with it. */
export function SelectionBar({ text, onShow, onClear }: SelectionBarProps) {
  useEffect(() => {
    const clear = (event: KeyboardEvent) => event.key === 'Escape' && !event.defaultPrevented && onClear()
    window.addEventListener('keydown', clear)
    return () => window.removeEventListener('keydown', clear)
  }, [onClear])
  return (
    <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-popover py-2 pl-4 pr-2 shadow-md">
      <span className="mr-2 whitespace-nowrap text-xs tabular-nums" aria-live="polite">
        {text}
      </span>
      <Button size="sm" onClick={onShow}>
        Show selected
      </Button>
      <Button size="sm" variant="ghost" onClick={onClear}>
        Clear
      </Button>
    </div>
  )
}
