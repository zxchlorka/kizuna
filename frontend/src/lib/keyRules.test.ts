import { describe, expect, it } from 'vitest'
import { findKeys, idBeside, keyShapes, keySubjects, likelyKind, readKey } from '@/lib/keyRules'

const message = JSON.stringify({
  ids: [
    { type: 'cookie', value: 'aaa-1', created_at: 1700000001 },
    { type: 'partner', value: 'bbb-2', created_at: 1700000001, partner_id: 10 },
    { type: 'idfa', value: 'ccc-3' },
  ],
})
const PATH = 'ids[].value'
const subject = (value: string) => keySubjects(message, PATH, { value })[0]
const refusal = keySubjects('{"type":"promo","id_type":"cookie","id":"ddd-4"}', 'id')[0]

describe('keySubjects', () => {
  it('reads each element with its own neighbours', () => {
    expect(keySubjects(message, PATH).map((item) => item.siblings[0].value)).toEqual(['cookie', 'partner', 'idfa'])
    expect(subject('bbb-2').siblings.map(({ path, value }) => [path, value])).toEqual([
      ['ids[].type', 'partner'],
      ['ids[].created_at', '1700000001'],
      ['ids[].partner_id', '10'],
    ])
  })

  it('takes the clicked element when two hold the same value', () => {
    const twins = '{"ids":[{"type":"a","v":"7"},{"type":"b","v":"7"}]}'
    expect(keySubjects(twins, 'ids[].v', { value: '7', at: [1] })[0].siblings[0].value).toBe('b')
  })
})

describe('likelyKind', () => {
  const kind = (message: string, path: string) => likelyKind(keySubjects(message, path)[0])?.path

  it('is the type beside an id that does not name itself', () => {
    expect(likelyKind(subject('aaa-1'))?.path).toBe('ids[].type')
    expect(likelyKind(refusal)?.path).toBe('id_type')
  })

  it('is absent when the id names itself', () => {
    expect(kind('{"type":"purchase","user_id":7}', 'user_id')).toBeUndefined()
    expect(kind('{"id":7}', 'id')).toBeUndefined()
  })
})

describe('idBeside', () => {
  const beside = (message: string, path: string) => idBeside(keySubjects(message, path)[0])?.path

  it('finds the id that a type talks about', () => {
    expect(beside(message, 'ids[].type')).toBe('ids[].value')
    expect(beside('{"id_type":"user","id":7,"created_at":1700000001}', 'id_type')).toBe('id')
    expect(beside('{"type":"ping","created_at":1700000001}', 'type')).toBeUndefined()
  })
})

describe('readKey', () => {
  const read = (before: string, of = subject('aaa-1'), after = '') => readKey({ before, after }, of, ':')

  it('knows the kind by its short or full name', () => {
    expect(read('c:')).toMatchObject({ named: 'c:*', kind: { path: 'ids[].type', value: 'cookie' } })
    expect(read('idfa:', subject('ccc-3')).kind?.value).toBe('idfa')
  })

  it('names a field that stands inside the key', () => {
    expect(read('partner:10:', subject('bbb-2'))).toMatchObject({
      pattern: 'partner:10:*',
      named: 'partner:{partner_id}:*',
      kind: { value: 'partner' },
    })
  })

  it('takes the field that fits, not the first type', () => {
    expect(read('off:c:', refusal)).toMatchObject({ named: 'off:c:*', kind: { path: 'id_type', value: 'cookie' } })
  })

  it('knows no kind when the key does not say it', () => {
    expect(read('profile:')).toEqual({ pattern: 'profile:*', named: 'profile:*', kind: undefined })
    expect(read('user:', undefined, ':cart').named).toBe('user:*:cart')
  })
})

describe('keyShapes', () => {
  const shapes = (keys: string[], of = subject('aaa-1'), patterns: string[] = []) =>
    keyShapes(keys, patterns, of, ':').map(({ before, after }) => `${before}*${after}`)

  it('asks for every known prefix, the frequent ones first, and for the type itself', () => {
    expect(shapes(['fp:x', 'c:y', 'c:z'])).toEqual(['c:*', 'fp:*', 'cookie:*'])
  })

  it('fills a varying middle from the message', () => {
    const keys = ['1', '2', '3', '4', '5'].map((id) => `partner:${id}:x`)
    expect(shapes(keys, subject('bbb-2'))).toEqual(['partner:partner:*', 'partner:10:*', 'partner:*'])
  })

  it('starts from what the user typed, with short names known from other keys', () => {
    const typed = keyShapes(['c:x', 'w:y'], [], refusal, ':', 'off').map(({ before }) => before)
    expect(typed).toEqual(['off:', 'off:promo:', 'off:cookie:', 'off:c:', 'c:', 'w:', 'promo:', 'cookie:'])
  })

  it('takes the patterns of saved links', () => {
    expect(shapes([], refusal, ['user:*:cart', 'off:{id_type}:{id}'])).toEqual(['user:*:cart', 'promo:*', 'cookie:*'])
  })

  it('stays small on a large keyspace', () => {
    const keys = Array.from({ length: 5000 }, (_, index) => `p${index}:x`)
    expect(shapes(keys)).toHaveLength(40)
  })
})

describe('findKeys', () => {
  const known = ['c:x', 'fp:x', 'idfa:x', 'profile:1', 'partner:1:x', 'partner:2:x', 'partner:3:x', 'partner:4:x']
  const search = async (stored: string[], more: string[] = [], kind?: string) => {
    const asked: string[] = []
    const found = await findKeys({
      subject: subject('aaa-1'),
      subjects: [message, ...more].flatMap((text) => keySubjects(text, PATH)),
      kind,
      keys: known,
      patterns: [],
      separator: ':',
      exists: async (key) => {
        asked.push(key)
        return stored.includes(key)
      },
    })
    expect(found.asked).toBe(asked.length)
    return { ...found, cases: found.cases.map(({ value, pattern }) => `${value} ${pattern}`) }
  }

  it('learns every kind from one click', async () => {
    const more =
      '{"ids":[{"type":"fingerprint","value":"old"},{"type":"fingerprint","value":"eee-5"},{"type":"oaid","value":"f"}]}'
    const found = await search(['c:aaa-1', 'partner:10:bbb-2', 'idfa:ccc-3', 'fp:eee-5'], [more])
    expect(found.kind).toBe('ids[].type')
    expect(found.cases).toEqual(['cookie c:*', 'partner partner:{partner_id}:*', 'idfa idfa:*', 'fingerprint fp:*'])
    expect(found.missing).toEqual(['oaid'])
    expect(found.asked).toBeLessThan(25)
  })

  it('learns the others when the clicked id has expired', async () => {
    const found = await search(['idfa:ccc-3', 'c:new'], ['{"ids":[{"type":"cookie","value":"new"}]}'], 'ids[].type')
    expect(found.own).toEqual([])
    expect(found.cases).toEqual(['cookie c:*', 'idfa idfa:*'])
    expect(found.missing).toEqual(['partner'])
  })

  it('takes a key the kind does not explain when the user says the key depends on it', async () => {
    expect((await search(['profile:aaa-1'], [], 'ids[].type')).cases).toEqual(['cookie profile:*'])
    const plain = await search(['profile:aaa-1'])
    expect(plain.cases).toEqual([])
    expect(plain.own.map(({ pattern }) => pattern)).toEqual(['profile:*'])
  })

  it('finds a key named after the type that is too rare to be loaded', async () => {
    const found = await findKeys({
      subject: subject('bbb-2'),
      subjects: [],
      keys: ['c:x', 'fp:x'],
      patterns: [],
      separator: ':',
      exists: async (key) => key === 'partner:10:bbb-2',
    })
    expect(found.cases).toEqual([{ value: 'partner', pattern: 'partner:{partner_id}:*' }])
  })

  it('passes a failed request on', async () => {
    const down = () => Promise.reject(new Error('down'))
    const asking = { subject: subject('aaa-1'), subjects: [], keys: known, patterns: [], separator: ':', exists: down }
    await expect(findKeys(asking)).rejects.toThrow('down')
  })
})
