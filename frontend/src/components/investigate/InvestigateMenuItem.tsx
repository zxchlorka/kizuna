import { useMemo } from 'react'
import { ScanSearch } from 'lucide-react'
import { FloatingMenuItem } from '@/components/ui/floating-menu'
import { useInvestigate } from '@/hooks/useInvestigate'
import { placesOfSameId, type LinkPlace } from '@/lib/investigate'
import { useLinksStore } from '@/stores/links'

interface InvestigateMenuItemProps {
  place: LinkPlace
  value: string | null
  onPick: () => void
}

/** Offered only for a value that saved links know as an id. */
export function InvestigateMenuItem({ place, value, onPick }: InvestigateMenuItemProps) {
  const links = useLinksStore((state) => state.links)
  const investigate = useInvestigate()
  const { connId, kind, scope, field } = place
  const known = useMemo(
    () => placesOfSameId(links, { connId, kind, scope, field }).length > 0,
    [links, connId, kind, scope, field]
  )
  if (!known || !value) return null
  return (
    <FloatingMenuItem
      onClick={() => {
        onPick()
        investigate(place, value)
      }}
    >
      <span className="flex items-center gap-2">
        <ScanSearch className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">
          Investigate <span className="font-mono">{value}</span>
        </span>
      </span>
    </FloatingMenuItem>
  )
}
