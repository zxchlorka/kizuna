import { useCallback, useState } from 'react'
import { InvestigateMenuItem } from '@/components/investigate/InvestigateMenuItem'
import { LinkEnd } from '@/components/links/LinkEnd'
import type { MenuPoint } from '@/components/links/LinkedValue'
import { FloatingMenu, FloatingMenuItem, FloatingMenuLabel, FloatingMenuSeparator } from '@/components/ui/floating-menu'
import { useOpenLinkSource, useOpenLinkTarget } from '@/hooks/useOpenLink'
import { linkPlace } from '@/lib/investigate'
import type { LinkRecord } from '@/types/api'

export interface LinkStep {
  link: LinkRecord
  end: 'source' | 'target'
}

/** Follows the links of one value: the only one right away, several through a menu. */
export function useFollowLinks() {
  const openTarget = useOpenLinkTarget()
  const openSource = useOpenLinkSource()
  const [choice, setChoice] = useState<{ at: MenuPoint; label: string; value: string; steps: LinkStep[] } | null>(null)

  const open = useCallback(
    ({ link, end }: LinkStep, value: string) => (end === 'target' ? openTarget : openSource)(link, value),
    [openTarget, openSource]
  )
  const follow = useCallback(
    (steps: LinkStep[], label: string, value: string, at: MenuPoint) => {
      if (steps.length === 1) open(steps[0], value)
      else if (steps.length > 1) setChoice({ at, label, value, steps })
    },
    [open]
  )

  // The value's own place: the end of the links that is not being opened.
  const from = choice && linkPlace(choice.steps[0].link, choice.steps[0].end === 'target' ? 'source' : 'target')
  const menu = choice && (
    <FloatingMenu x={choice.at.x} y={choice.at.y} onClose={() => setChoice(null)}>
      <FloatingMenuLabel>
        <span className="font-mono">
          {choice.label} = {choice.value}
        </span>
      </FloatingMenuLabel>
      {choice.steps.map((step) => (
        <FloatingMenuItem
          key={`${step.link.id}-${step.end}`}
          onClick={() => {
            open(step, choice.value)
            setChoice(null)
          }}
        >
          <LinkEnd link={step.link} end={step.end} value={choice.value} />
        </FloatingMenuItem>
      ))}
      {from && (
        <>
          <FloatingMenuSeparator />
          <InvestigateMenuItem place={from} value={choice.value} onPick={() => setChoice(null)} />
        </>
      )}
    </FloatingMenu>
  )
  return { follow, menu }
}
