import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { placeKey, type LinkPlace } from '@/lib/investigate'
import { useInvestigationStore } from '@/stores/investigation'

const table = (name: string): LinkPlace => ({ connId: 'p', kind: 'postgres', scope: name, field: 'user_id' })
const key: LinkPlace = { connId: 'r', kind: 'redis', scope: 'profile:*', field: '' }
const topic: LinkPlace = { connId: 'k', kind: 'kafka', scope: 'orders.events', field: 'user.id' }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const rows = (...list: unknown[]) =>
  json({ columns: [{ name: 'id', data_type: 'int8' }], rows: list, total: list.length, has_more: false })
const message = (offset: number) => ({ partition: 0, offset, timestamp: '', key: '', value: '{}', format: 'json' })

const store = () => useInvestigationStore.getState()
const finding = (place: LinkPlace) => store().findings.find((item) => placeKey(item.place) === placeKey(place))
const query = (value = '1019', hours = 24) => ({ start: key, value, hours })
const settled = () =>
  vi.waitFor(() =>
    expect(store().findings.every((item) => item.state !== 'running' && item.state !== 'waiting')).toBe(true)
  )

let answer: (url: string, signal: AbortSignal) => Promise<Response>
const asked: string[] = []

beforeEach(() => {
  asked.length = 0
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    asked.push(decodeURIComponent(url))
    return answer(url, init.signal as AbortSignal)
  })
})
afterEach(() => {
  store().close()
  vi.unstubAllGlobals()
})

const hang = (signal: AbortSignal) =>
  new Promise<Response>((_, reject) =>
    signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
  )

describe('an investigation', () => {
  it('keeps a missing key apart from a failed table', async () => {
    answer = async (url) =>
      url.includes('/r/') ? json({ error: 'not found' }, 404) : json({ error: 'no such table' }, 404)
    store().open(query(), [table('orders'), key])
    await settled()
    expect(finding(key)).toMatchObject({ state: 'done', count: 0 })
    expect(finding(table('orders'))).toMatchObject({ state: 'failed', error: 'no such table' })
  })

  it('asks Redis before the tables and reads four places at a time', async () => {
    answer = (_, signal) => hang(signal)
    store().open(query(), ['a', 'b', 'c', 'd', 'e'].map(table).concat(key))
    expect(asked).toHaveLength(4)
    expect(asked[0]).toContain('profile:1019')
    store().cancel(placeKey(table('a')))
    expect(finding(table('a'))?.state).toBe('stopped')
    expect(asked).toHaveLength(5)
  })

  it('walks a topic to the start of the period and keeps the cursor when stopped', async () => {
    let step = 0
    answer = async (_, signal) => {
      step += 1
      if (step === 3) return hang(signal)
      return json({
        rows: [message(10 - step)],
        meta: { has_older: step < 4, next_before_offsets: { 0: 10 - step }, scanned: 5 },
      })
    }
    store().open(query(), [topic])
    await vi.waitFor(() => expect(asked).toHaveLength(3))
    store().cancel(placeKey(topic))
    expect(finding(topic)).toMatchObject({ state: 'stopped', count: 2, scanned: 10, cursor: { 0: 8 } })
    store().run(placeKey(topic))
    await settled()
    expect(asked[3]).toContain('"before_offsets","op":"eq","value":"{\\"0\\":8}"')
    expect(finding(topic)).toMatchObject({ state: 'done', count: 3, scanned: 15, more: false })
    expect(new Set(asked.map((url) => /from_timestamp","op":"eq","value":"([^"]+)/.exec(url)?.[1])).size).toBe(1)
  })

  it('reads only the topics again for another period', async () => {
    answer = async (url) => (url.includes('/k/') ? json({ rows: [], meta: {} }) : rows({ id: 1 }))
    store().open(query(), [table('orders'), topic])
    await settled()
    store().open(query('1019', 0), [table('orders'), topic])
    await settled()
    expect(asked.map((url) => url.split('/')[3])).toEqual(['p', 'k', 'k'])
    expect(asked[2]).not.toContain('from_timestamp')
  })

  it('does not let a slow answer for the last id land on this one', async () => {
    let release = (_: Response) => undefined as void
    answer = () => new Promise((resolve) => (release = resolve))
    store().open(query('1'), [table('orders')])
    const late = release
    answer = async () => rows({ id: 2 }, { id: 3 })
    store().open(query('2'), [table('orders')])
    await settled()
    late(rows({ id: 1 }))
    await Promise.resolve()
    expect(finding(table('orders'))).toMatchObject({ state: 'done', count: 2 })
  })

  it('stops with the screen and goes on when it is back', async () => {
    answer = (_, signal) => hang(signal)
    store().open(query(), [table('orders')])
    store().pause()
    expect(finding(table('orders'))?.state).toBe('stopped')
    answer = async () => rows({ id: 1 })
    store().open(query(), [table('orders')])
    await settled()
    expect(finding(table('orders'))).toMatchObject({ state: 'done', count: 1 })
    expect(store().shown).toBe(placeKey(table('orders')))
  })
})
