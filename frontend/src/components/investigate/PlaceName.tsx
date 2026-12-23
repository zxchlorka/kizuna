import { placeParts, placeText, type LinkPlace } from '@/lib/investigate'
import { cn } from '@/lib/utils'

/** A place as links show it elsewhere: the object bright, the rest one step back. */
export function PlaceName({ place, value, className }: { place: LinkPlace; value?: string; className?: string }) {
  return (
    <span className={cn('min-w-0 truncate font-mono text-xs', className)} title={placeText(place, value)}>
      {placeParts(place, value).map((part, index) => (
        <span key={index} className={part.main ? 'text-foreground' : 'text-muted-foreground'}>
          {part.text}
        </span>
      ))}
    </span>
  )
}
