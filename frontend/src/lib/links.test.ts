import { describe, expect, it } from 'vitest'
import {
  buildRedisKey,
  canReverse,
  fieldLinks,
  isKeyTemplate,
  linkTargetLabel,
  linkValueFromMessage,
  mergeKeyCases,
  renderKeyTemplate,
  templatePaths,
  connectionLinks,
  extractMessageField,
  isPerElementExtract,
  keyLevelRedisLinks,
  linkSummary,
  linkTouchesObject,
  memberRedisLinks,
  selectionRedisLinks,
  valueRedisLinks,
  defaultRedisExtract,
  redisExtractChoices,
  redisSourceValue,
  groupByTarget,
  linkEndParts,
  linkedFields,
  sameLink,
} from '@/lib/links'
import type { LinkRecord } from '@/types/api'

describe('extractMessageField', () => {
  // Backward compatibility: existing saved links use bare dot-paths and must
  // resolve exactly as they did before the canonical-grammar rewrite.
  it('extracts a top-level scalar (string)', () => {
    expect(extractMessageField('{"user_id":"u-42"}', 'user_id')).toBe('u-42')
  })

  it('extracts a nested dot-path scalar', () => {
    expect(extractMessageField('{"user":{"id":"u-7"}}', 'user.id')).toBe('u-7')
  })

  it('stringifies numeric and boolean leaves', () => {
    expect(extractMessageField('{"n":123}', 'n')).toBe('123')
    expect(extractMessageField('{"ok":true}', 'ok')).toBe('true')
  })

  // The extracted scalar becomes a lookup key. Through a plain JSON.parse this
  // id comes back as …200, and the link lands on a key that does not exist.
  it('keeps an int64 id exact', () => {
    expect(extractMessageField('{"profile_id":2091885016401416192}', 'profile_id')).toBe(
      '2091885016401416192'
    )
  })

  it('returns null for a missing path', () => {
    expect(extractMessageField('{"user":{"id":1}}', 'user.name')).toBeNull()
  })

  it('returns null for a null leaf', () => {
    expect(extractMessageField('{"src":{"timezone_offset":null}}', 'src.timezone_offset')).toBeNull()
  })

  it('returns null for an object leaf (not a linkable scalar)', () => {
    expect(extractMessageField('{"user":{"id":1}}', 'user')).toBeNull()
  })

  it('returns null for invalid JSON', () => {
    expect(extractMessageField('{not json', 'a')).toBeNull()
  })

  it('returns null for an empty field', () => {
    expect(extractMessageField('{"a":1}', '')).toBeNull()
  })

  // New capability: array wildcards and bracket-notation keys.
  it('extracts the first scalar through an array wildcard', () => {
    expect(
      extractMessageField('{"src":{"event_data":{"events":[{"name":"View"},{"name":"Auth"}]}}}', 'src.event_data.events[].name'),
    ).toBe('View')
  })

  it('addresses a key containing a dot via bracket notation', () => {
    expect(extractMessageField('{"key.with.dot":{"name":"Zulu"}}', '["key.with.dot"].name')).toBe('Zulu')
  })

  it('does not match a dotted key through a plain dot-path', () => {
    expect(extractMessageField('{"key.with.dot":{"name":"Zulu"}}', 'key.with.dot.name')).toBeNull()
  })
})

function link(partial: Partial<LinkRecord>): LinkRecord {
  return {
    id: 'l1',
    source_conn_id: 'redis-1',
    source_kind: 'redis',
    source_scope: 'profile:*',
    target_conn_id: 'redis-1',
    target_kind: 'redis',
    key_pattern: 'c:*',
    ...partial,
  }
}

describe('isPerElementExtract', () => {
  it('is true for member and selection', () => {
    expect(isPerElementExtract('member')).toBe(true)
    expect(isPerElementExtract('selection')).toBe(true)
  })

  it('is false for key-level modes and for undefined', () => {
    expect(isPerElementExtract('value_field')).toBe(false)
    expect(isPerElementExtract('key_capture')).toBe(false)
    expect(isPerElementExtract('string_value')).toBe(false)
    expect(isPerElementExtract(undefined)).toBe(false)
  })
})

describe('selectionRedisLinks', () => {
  const cookies = link({ id: 'c', source_extract: 'selection', source_field: 'cookie_ids', key_pattern: 'c:*' })
  const devices = link({ id: 'd', source_extract: 'selection', source_field: 'device_ids', key_pattern: 'd:*' })
  const anywhere = link({ id: 'any', source_extract: 'selection', key_pattern: 'x:*' })
  const all = [cookies, devices, anywhere]

  it('offers only the link of the field that was clicked', () => {
    expect(selectionRedisLinks(all, 'redis-1', 'profile:42', 'cookie_ids').map((l) => l.id)).toEqual(['c', 'any'])
  })

  it('does not offer a foreign field link', () => {
    expect(selectionRedisLinks(all, 'redis-1', 'profile:42', 'device_ids').map((l) => l.id)).toEqual(['d', 'any'])
  })

  it('offers only field-less links when there is no field (collection element)', () => {
    expect(selectionRedisLinks(all, 'redis-1', 'profile:42', undefined).map((l) => l.id)).toEqual(['any'])
  })

  it('ignores links of another connection', () => {
    expect(selectionRedisLinks(all, 'redis-2', 'profile:42', 'cookie_ids')).toEqual([])
  })

  it('ignores links whose key pattern does not match', () => {
    expect(selectionRedisLinks(all, 'redis-1', 'session:42', 'cookie_ids')).toEqual([])
  })
})

describe('memberRedisLinks and keyLevelRedisLinks', () => {
  const member = link({ id: 'm', source_scope: 'c:*', source_extract: 'member' })
  const selection = link({ id: 's', source_extract: 'selection', source_field: 'cookie_ids' })
  const keyLevel = link({ id: 'k', source_extract: 'value_field', source_field: 'owner_id' })
  const all = [member, selection, keyLevel]

  it('member links are matched by key pattern only', () => {
    expect(memberRedisLinks(all, 'redis-1', 'c:abc').map((l) => l.id)).toEqual(['m'])
  })

  it('key-level links exclude every per-element mode', () => {
    expect(keyLevelRedisLinks(all, 'redis-1', 'profile:42').map((l) => l.id)).toEqual(['k'])
  })
})

// Which links a click into the value may follow. Before these existed, a
// string_value link could only be followed from the header menu, so a link just
// created looked like one that had failed to save.
describe('valueRedisLinks', () => {
  const stringValue = link({ id: 'sv', source_extract: 'string_value' })
  const valueField = link({ id: 'vf', source_extract: 'value_field', source_field: 'owner_id' })
  const keyCapture = link({ id: 'kc', source_extract: 'key_capture' })
  const member = link({ id: 'm', source_extract: 'member' })
  const selection = link({ id: 's', source_extract: 'selection' })
  const all = [stringValue, valueField, keyCapture, member, selection]

  it('takes the links that read the value itself', () => {
    expect(valueRedisLinks(all, 'redis-1', 'profile:42').map((l) => l.id)).toEqual(['sv', 'vf'])
  })

  it('leaves out key_capture, which reads the name rather than the value', () => {
    expect(valueRedisLinks(all, 'redis-1', 'profile:42').map((l) => l.id)).not.toContain('kc')
  })

  it('ignores another connection and a key the pattern does not match', () => {
    expect(valueRedisLinks(all, 'redis-2', 'profile:42')).toEqual([])
    expect(valueRedisLinks(all, 'redis-1', 'session:42')).toEqual([])
  })
})

// A key, table or topic with no links of its own used to show an empty menu,
// which looks the same as a connection with nothing configured. This group is
// what tells those two apart.
describe('connectionLinks', () => {
  const outgoing = link({ id: 'out', source_conn_id: 'redis-1', target_conn_id: 'kafka-1', target_kind: 'kafka' })
  const incoming = link({ id: 'in', source_conn_id: 'kafka-1', source_kind: 'kafka', target_conn_id: 'redis-1' })
  const elsewhere = link({ id: 'other', source_conn_id: 'pg-9', source_kind: 'postgres', target_conn_id: 'kafka-1', target_kind: 'kafka' })
  const all = [outgoing, incoming, elsewhere]

  it('includes links in both directions, since either end is "on this connection"', () => {
    expect(connectionLinks(all, 'redis-1').map((l) => l.id)).toEqual(['out', 'in'])
  })

  it('leaves out links that never touch the connection', () => {
    expect(connectionLinks(all, 'redis-1').map((l) => l.id)).not.toContain('other')
  })

  it('drops what the menu already lists above it, so the group adds information', () => {
    expect(connectionLinks(all, 'redis-1', [outgoing]).map((l) => l.id)).toEqual(['in'])
  })

  it('is empty for a connection with nothing wired up', () => {
    expect(connectionLinks(all, 'redis-unused')).toEqual([])
  })
})

// Belonging and navigability are different questions. Conflating them put a
// link aimed straight at the open object under "Elsewhere on this connection",
// on screen next to a "No links for this table" line about that same table.
describe('linkTouchesObject', () => {
  it('matches a link whose source is the open object', () => {
    const l = link({ source_conn_id: 'pg-1', source_kind: 'postgres', source_scope: 'public.orders' })
    expect(linkTouchesObject(l, 'pg-1', 'public.orders', 'postgres')).toBe(true)
  })

  it('matches a link aimed AT the open object even when it cannot be reversed', () => {
    // Redis value_field source: canReverse() is false, but the link still
    // points at this very table.
    const l = link({
      source_conn_id: 'redis-1',
      source_kind: 'redis',
      source_extract: 'value_field',
      target_conn_id: 'pg-1',
      target_kind: 'postgres',
      table: 'public.orders',
      column: 'user_id',
    })
    expect(canReverse(l)).toBe(false)
    expect(linkTouchesObject(l, 'pg-1', 'public.orders', 'postgres')).toBe(true)
  })

  it('does not match a different object on the same connection', () => {
    const l = link({ source_conn_id: 'pg-1', source_kind: 'postgres', source_scope: 'public.users' })
    expect(linkTouchesObject(l, 'pg-1', 'public.orders', 'postgres')).toBe(false)
  })

  it('matches Redis by key pattern at either end', () => {
    const src = link({ source_conn_id: 'redis-1', source_kind: 'redis', source_scope: 'profile:*' })
    const tgt = link({ target_conn_id: 'redis-1', target_kind: 'redis', key_pattern: 'c:*' })
    expect(linkTouchesObject(src, 'redis-1', 'profile:42', 'redis')).toBe(true)
    expect(linkTouchesObject(tgt, 'redis-1', 'c:abc', 'redis')).toBe(true)
    expect(linkTouchesObject(tgt, 'redis-1', 'other:abc', 'redis')).toBe(false)
  })

  it('matches a Kafka topic at either end', () => {
    const tgt = link({ target_conn_id: 'k-1', target_kind: 'kafka', target_topic: 'events_v2' })
    expect(linkTouchesObject(tgt, 'k-1', 'events_v2', 'kafka')).toBe(true)
    expect(linkTouchesObject(tgt, 'k-1', 'other_topic', 'kafka')).toBe(false)
  })

  it('ignores an object on a different connection', () => {
    const l = link({ source_conn_id: 'pg-1', source_kind: 'postgres', source_scope: 'public.orders' })
    expect(linkTouchesObject(l, 'pg-2', 'public.orders', 'postgres')).toBe(false)
  })
})

// Two links between same-named objects on different servers render identically
// without their connection names -- and these rows are not clickable, so the
// label is all the reader gets.
describe('linkSummary connection names', () => {
  const names: Record<string, string> = { 'redis-1': 'stage redis', 'pg-1': 'prod postgres' }
  const nameOf = (id: string) => names[id] ?? id

  it('leaves the summary unnamed when no resolver is given', () => {
    const l = link({ source_scope: 'profile:*', key_pattern: 'c:*' })
    expect(linkSummary(l)).toBe('redis:profile:* → redis:c:*')
  })

  it('names both ends when a resolver is given', () => {
    const l = link({
      source_conn_id: 'redis-1',
      source_scope: 'profile:*',
      target_conn_id: 'pg-1',
      target_kind: 'postgres',
      table: 'public.orders',
      column: 'user_id',
    })
    expect(linkSummary(l, nameOf)).toBe('stage redis · redis:profile:* → prod postgres · postgres:public.orders.user_id')
  })

  it('tells apart two links that are otherwise identical', () => {
    const a = link({ id: 'a', source_conn_id: 'redis-1', source_scope: 'profile:*', target_conn_id: 'redis-1' })
    const b = link({ id: 'b', source_conn_id: 'redis-1', source_scope: 'profile:*', target_conn_id: 'pg-1' })
    expect(linkSummary(a)).toBe(linkSummary(b))
    expect(linkSummary(a, nameOf)).not.toBe(linkSummary(b, nameOf))
  })
})

describe('key templates', () => {
  const message = '{"id_type":"idfa","id":"AB-12","user":{"id":1019},"big":9007199254740993,"user.id":7}'
  const link = (key_pattern: string, source_field = 'id'): LinkRecord => ({
    id: 'l1',
    source_conn_id: 'k',
    source_kind: 'kafka',
    source_scope: 'events',
    source_field,
    target_conn_id: 'r',
    target_kind: 'redis',
    key_pattern,
  })

  it('tells a template from a star pattern', () => {
    expect(isKeyTemplate('device:{id_type}:{id}')).toBe(true)
    expect(isKeyTemplate('profile:*')).toBe(false)
  })

  it('lists placeholder paths in order', () => {
    expect(templatePaths('device:{id_type}:{id}')).toEqual(['id_type', 'id'])
  })

  it('renders every placeholder from the message', () => {
    expect(renderKeyTemplate('device:{id_type}:{id}', message)).toBe('device:idfa:AB-12')
  })

  it('returns null instead of a half-built key', () => {
    expect(renderKeyTemplate('device:{id_type}:{missing}', message)).toBeNull()
  })

  it('keeps every digit of a large id', () => {
    expect(renderKeyTemplate('n:{big}', message)).toBe('n:9007199254740993')
  })

  it('tells a dotted key from a nested path', () => {
    expect(renderKeyTemplate('a:{["user.id"]}:{user.id}', message)).toBe('a:7:1019')
  })

  it('uses the pinned value for the clicked field', () => {
    expect(renderKeyTemplate('device:{id_type}:{id}', message, { path: 'id', value: 'ZZ' })).toBe('device:idfa:ZZ')
  })

  describe('fields of array elements', () => {
    const pair = '{ids[].type}:{ids[].value}'
    const list = JSON.stringify({
      user: 7,
      ids: [{ type: 'cookie' }, { type: 'cookie', value: 'a1' }, { type: 'partner', value: 'b2', partner_id: 10 }],
    })
    it('takes the type of the clicked element', () => {
      expect(renderKeyTemplate(pair, list, { path: 'ids[].value', value: 'b2', at: [2] })).toBe('partner:b2')
      // A table cell knows the value only.
      expect(renderKeyTemplate(pair, list, { path: 'ids[].value', value: 'b2' })).toBe('partner:b2')
      expect(renderKeyTemplate(pair, list, { path: 'ids[].type', value: 'partner', at: [2] })).toBe('partner:b2')
    })

    it('never mixes two elements', () => {
      expect(renderKeyTemplate(pair, list)).toBe('cookie:a1')
      expect(renderKeyTemplate(`{user}:${pair}`, list, { path: 'user', value: '7' })).toBe('7:cookie:a1')
      expect(renderKeyTemplate(pair, list, { path: 'ids[].type', value: 'cookie', at: [0] })).toBeNull()
    })

    it('tells apart two elements with the same value', () => {
      const twins = '{"ids":[{"type":"a","value":"1"},{"type":"b","value":"1"}]}'
      expect(renderKeyTemplate(pair, twins, { path: 'ids[].value', value: '1', at: [1] })).toBe('b:1')
    })

  })

  describe('a key that depends on a field', () => {
    const list = JSON.stringify({
      shop: 3,
      ids: [
        { type: 'cookie', value: 'a1' },
        { type: 'partner', value: 'b2', partner_id: 10 },
        { type: 'partner', value: 'c3' },
        { type: 'other', value: 'd4' },
      ],
    })
    const depends = {
      ...link('', 'ids[].value'),
      key_pattern: undefined,
      key_field: 'ids[].type',
      key_cases: [
        { value: 'cookie', pattern: 'c:*' },
        { value: 'partner', pattern: 'partner:{partner_id}:*' },
      ],
    }
    const open = (value: string, at: number, path = 'ids[].value') =>
      linkValueFromMessage(depends, list, { path, value, at: [at] })

    it('opens the key of the clicked id', () => {
      expect(open('a1', 0)).toBe('c:a1')
      expect(open('b2', 1)).toBe('partner:10:b2')
      // A table cell knows the value only.
      expect(linkValueFromMessage(depends, list, { path: 'ids[].value', value: 'b2' })).toBe('partner:10:b2')
    })

    it('opens the same key from the field it depends on', () => {
      expect(open('partner', 1, 'ids[].type')).toBe('partner:10:b2')
      expect(fieldLinks([depends], 'ids[].type')).toEqual([depends])
      expect(fieldLinks([depends], 'ids[].value')).toEqual([depends])
    })

    it('has no key for a value without a case or a missing neighbour', () => {
      expect(open('d4', 3)).toBeNull()
      expect(open('c3', 2)).toBeNull()
    })

    it('takes the first id that has a key when nothing was clicked', () => {
      expect(linkValueFromMessage({ ...depends, key_cases: [depends.key_cases[1]] }, list)).toBe('partner:10:b2')
    })

    it('finds a field of the whole message too, and keeps $ in ids', () => {
      const shop = { ...depends, key_cases: [{ value: 'cookie', pattern: '{shop}:*' }] }
      expect(linkValueFromMessage(shop, list)).toBe('3:a1')
      expect(linkValueFromMessage(depends, '{"ids":[{"type":"cookie","value":"$&"}]}')).toBe('c:$&')
    })

    it('reads as its patterns and shows the finished key', () => {
      expect(linkEndParts(depends, 'target')).toEqual([{ text: 'c:*, partner:{partner_id}:*', main: true }])
      expect(linkEndParts(depends, 'target', 'c:a1')).toEqual([{ text: 'c:a1', main: true }])
      expect(linkTargetLabel(depends, 'c:a1')).toBe('Redis: c:a1')
      expect(canReverse(depends)).toBe(false)
    })

    it('belongs to the keys of every case', () => {
      const touches = (key: string) => linkTouchesObject(depends, 'r', key, 'redis')
      expect(['c:x', 'partner:10:x', 'profile:x'].map(touches)).toEqual([true, true, false])
    })

    it('merges cases, the new one wins', () => {
      const added = [{ value: 'cookie', pattern: 'ck:*' }]
      expect(mergeKeyCases(depends.key_cases, added)).toEqual([depends.key_cases[1], added[0]])
    })
  })

  it('resolves a link value: template, pinned field, plain field', () => {
    expect(linkValueFromMessage(link('device:{id_type}:{id}'), message)).toBe('device:idfa:AB-12')
    expect(linkValueFromMessage(link('profile:*', 'user.id'), message, { path: 'user.id', value: '42' })).toBe('42')
    expect(linkValueFromMessage(link('profile:*', 'user.id'), message)).toBe('1019')
  })

  it('opens a template value as the key itself', () => {
    expect(buildRedisKey('device:{id_type}:{id}', 'device:idfa:AB-12')).toBe('device:idfa:AB-12')
    expect(linkTargetLabel(link('device:{id_type}:{id}'), 'device:idfa:AB-12')).toBe('Redis: device:idfa:AB-12')
    expect(canReverse(link('device:{id_type}:{id}'))).toBe(false)
  })

  it('finds the links of one field', () => {
    const plain = link('profile:*', 'user.id')
    const template = { ...link('device:{id_type}:{id}'), id: 'l2' }
    expect(fieldLinks([plain, template], 'user.id')).toEqual([plain])
    expect(fieldLinks([plain, template], 'order.id')).toEqual([])
    expect(fieldLinks([plain, template], 'id_type')).toEqual([template])
  })
})

describe('redis source choices', () => {
  const hash = {
    key: 'session:ab12',
    type: 'redis_hash',
    stringValue: '',
    hashRows: [
      { field: 'user_id', value: '1019' },
      { field: 'cookie_ids', value: 'c1,c2' },
    ],
  }
  const json = { key: 'gaid:ff00', type: 'redis_string', stringValue: '{"user":{"id":1019}}', hashRows: [] }
  const clickedHash = { ...hash, clicked: { member: 'c1,c2', field: 'cookie_ids', token: 'c2' } }

  it('offers what the key type allows', () => {
    expect(redisExtractChoices(hash)).toEqual(['key_capture', 'value_field'])
    expect(redisExtractChoices(json)).toEqual(['key_capture', 'value_field', 'string_value'])
    expect(redisExtractChoices({ ...json, stringValue: 'plain' })).toEqual(['key_capture', 'string_value'])
    expect(redisExtractChoices(clickedHash)).toEqual(['key_capture', 'value_field', 'member', 'selection'])
    // A string has no elements: a right-click there is text only.
    expect(redisExtractChoices({ ...json, clicked: { member: '{...}', token: null } })).toEqual([
      'key_capture',
      'value_field',
      'string_value',
    ])
  })

  it('starts on the click, else on the key part', () => {
    expect(defaultRedisExtract(hash, 'session:*')).toBe('key_capture')
    expect(defaultRedisExtract(hash, 'session')).toBe('value_field')
    expect(defaultRedisExtract(clickedHash, 'session:*')).toBe('selection')
    expect(defaultRedisExtract({ ...hash, clicked: { member: 'c1,c2', token: null } }, 'session:*')).toBe('member')
  })

  it('reads the value each way', () => {
    expect(redisSourceValue('key_capture', 'session:*', '', hash)).toBe('ab12')
    expect(redisSourceValue('key_capture', 'other:*', '', hash)).toBeNull()
    expect(redisSourceValue('value_field', 'session:*', 'user_id', hash)).toBe('1019')
    expect(redisSourceValue('value_field', 'gaid:*', 'user.id', json)).toBe('1019')
    expect(redisSourceValue('string_value', 'gaid:*', '', json)).toBe('{"user":{"id":1019}}')
    expect(redisSourceValue('member', 'session:*', '', clickedHash)).toBe('c1,c2')
    expect(redisSourceValue('selection', 'session:*', '', clickedHash)).toBe('c2')
  })
})

describe('sameLink', () => {
  const link = {
    source_conn_id: 'k1',
    source_kind: 'kafka',
    source_scope: 'orders.events',
    source_field: 'user.id',
    target_conn_id: 'r1',
    target_kind: 'redis',
    key_pattern: 'profile:*',
  } as const

  it('treats an absent field as an empty one and ignores the id', () => {
    const saved = { ...link, id: 'l1', table: '', name: 'Profile' }
    expect(sameLink(saved, link)).toBe(true)
  })

  it('tells links apart by the source field and by the target', () => {
    expect(sameLink(link, { ...link, source_field: 'order.id' })).toBe(false)
    expect(sameLink(link, { ...link, key_pattern: 'user:*' })).toBe(false)
  })
})

describe('linkEndParts', () => {
  const base = { id: 'l', source_conn_id: 'k', source_kind: 'kafka', source_scope: 'orders.events', source_field: 'user.id' }
  const make = (target: object) => ({ ...base, target_conn_id: 't', ...target }) as LinkRecord
  const main = (link: LinkRecord, value?: string | null) =>
    linkEndParts(link, 'target', value).map((part) => (part.main ? `[${part.text}]` : part.text)).join('')

  it('marks the object and leaves the value plain', () => {
    expect(main(make({ target_kind: 'postgres', table: 'public.users', column: 'id' }), '7')).toBe('public.[users].id = 7')
    expect(main(make({ target_kind: 'redis', key_pattern: 'user:*:settings' }), '$&')).toBe('[user:]$&[:settings]')
    expect(main(make({ target_kind: 'kafka', target_topic: 'audit', target_field: 'actor' }), '7')).toBe('[audit] actor = 7')
  })

  it('shows a filled template as the key itself', () => {
    expect(main(make({ target_kind: 'redis', key_pattern: '{type}:{id}' }), 'ios:dev-1')).toBe('[ios:dev-1]')
  })

  it('reads as the rule without a value', () => {
    expect(main(make({ target_kind: 'redis', key_pattern: 'profile:*' }), null)).toBe('[profile:*]')
    expect(linkEndParts(make({ target_kind: 'redis', key_pattern: 'x:*' }), 'source')).toEqual([
      { text: 'orders.events', main: true },
      { text: ' user.id' },
    ])
  })
})

it('groupByTarget keeps the links to one connection together', () => {
  const link = (id: string, target_kind: string, name: string) =>
    ({ id, target_kind, target_conn_id: target_kind, [target_kind === 'redis' ? 'key_pattern' : 'table']: name }) as unknown as LinkRecord
  const mixed = [link('1', 'postgres', 'b'), link('2', 'redis', 'z'), link('3', 'postgres', 'a'), link('4', 'redis', 'y')]
  expect(groupByTarget(mixed).map(({ id }) => id)).toEqual(['3', '1', '4', '2'])
})

it('linkedFields names every field a link starts from, templates and reverse links included', () => {
  const link = (fields: object) =>
    ({ id: 'l', source_conn_id: 'k', source_kind: 'kafka', source_scope: 'events', target_kind: 'redis', ...fields }) as LinkRecord
  const found = linkedFields(
    [
      link({ source_field: 'user.id', key_pattern: 'profile:*' }),
      link({ source_field: 'user.id', target_kind: 'postgres', table: 'public.users', column: 'id' }),
      link({ source_field: 'type', key_pattern: '{type}:{id}' }),
    ],
    [link({ source_kind: 'postgres', source_scope: 'public.orders', source_field: 'id', target_kind: 'kafka', target_field: 'order.id' })]
  )
  expect([...found]).toEqual([
    ['user.id', '→ profile:*\n→ public.users.id'],
    ['type', '→ {type}:{id}'],
    ['id', '→ {type}:{id}'],
    ['order.id', '← public.orders.id'],
  ])
})
