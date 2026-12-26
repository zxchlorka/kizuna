import { Waypoints } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { mapPath } from '@/lib/linkMap'
import { cn } from '@/lib/utils'

interface MapButtonProps {
  /** Without a connection the map of everything opens. */
  connId?: string
  /** The object to put in the centre. */
  at?: string
  label?: string
  title: string
  className?: string
}

export function MapButton({ connId, at, label = 'Map', title, className }: MapButtonProps) {
  const navigate = useNavigate()
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={cn('h-8 shrink-0 gap-1.5', className)}
      onClick={() => navigate(mapPath(connId, at))}
      title={title}
    >
      <Waypoints className="h-3.5 w-3.5" />
      {label}
    </Button>
  )
}
