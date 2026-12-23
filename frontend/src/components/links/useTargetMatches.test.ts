import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { useTargetMatches } from '@/components/links/useTargetMatches'
import type { TargetMatch } from '@/lib/linkTargets'
import { useWorkspaceStore } from '@/stores/workspace'
import type { LinkKind } from '@/types/api'

function matchesFor(source: { connId: string; kind: LinkKind; scope: string }): TargetMatch[] {
  let found: TargetMatch[] = []
  const Probe = () => {
    found = useTargetMatches('1019', 'user', source)
    return null
  }
  renderToString(createElement(Probe))
  return found
}

describe('useTargetMatches', () => {
  afterEach(() => useWorkspaceStore.setState({ tabs: [], treeItems: {} }))

  const loadTree = (...names: string[]) =>
    useWorkspaceStore.setState({
      tabs: [],
      treeItems: { 'r1::': names.map((name) => ({ name, type: 'redis_hash' })) as never },
    })

  it('finds a key that is loaded in the tree but not open', () => {
    loadTree('profile:1019', 'profile:1020', 'a{b}:1019')
    const found = matchesFor({ connId: 'k1', kind: 'kafka', scope: 'orders.events' })
    expect(found.map((match) => [match.connId, match.keyPattern])).toEqual([['r1', 'profile:*']])
  })

  it('does not offer the source keys as their own target', () => {
    loadTree('profile:1019', 'user:1019:settings')
    const found = matchesFor({ connId: 'r1', kind: 'redis', scope: 'profile:*' })
    expect(found.map((match) => match.keyPattern)).toEqual(['user:*:settings'])
  })
})
