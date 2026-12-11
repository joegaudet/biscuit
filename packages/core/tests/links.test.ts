import { describe, expect, it } from 'vitest'
import {
  emailRule,
  findMentions,
  linkRecords,
  memoryStore,
  PERSON_KEY_RELATION,
  personKeyRef,
  type Link,
  type MirrorRecord,
  type PersonRule,
  type RecordRef,
} from '../src/index.js'
import { acme, chat, personRecord } from './fake.js'

const connectors = [acme(), chat()]
const issue = (id: string): RecordRef => ({ connector: 'acme', type: 'issue', id })
const message = (id: string, text?: string): MirrorRecord => ({
  connector: 'chat',
  type: 'message',
  id,
  data: {},
  ...(text === undefined ? {} : { text }),
})
const user = (connector: string, id: string): RecordRef => ({ connector, type: 'user', id })

function samePerson(links: readonly Link[]): string[] {
  return links
    .filter(link => link.relation === 'same-person')
    .map(link => `${link.from.connector}:${link.from.id}>${link.to.connector}:${link.to.id}`)
    .sort()
}

describe('findMentions', () => {
  it('finds URLs and keys, one link for each record, and skips what resolve skips', () => {
    const from = { connector: 'chat', type: 'message', id: 'm1' }
    const links = findMentions(
      from,
      'ACME-5, https://acme.test/issues/5, ACME-7, ACME-7, ACME-0 and https://other.test/issues/9',
      connectors,
    )
    expect(links).toEqual([
      { from, to: issue('5'), relation: 'mentions', source: 'url' },
      { from, to: issue('7'), relation: 'mentions', source: 'key' },
    ])
  })

  it('does not link a record to itself, and leaves the pattern of the connector alone', () => {
    const pattern = connectors[0]!.references![0]!.pattern
    pattern.lastIndex = 3
    expect(findMentions(issue('5'), 'https://acme.test/issues/5', connectors)).toEqual([])
    expect(pattern.lastIndex).toBe(3)
    pattern.lastIndex = 0
  })
})

describe('linkRecords: mentions', () => {
  it('stores the links and replaces them when the text changes', async () => {
    const store = memoryStore()
    const run = (records: MirrorRecord[], deleted: RecordRef[] = []) =>
      linkRecords({ store, connectors, tenant: 't1', records, deleted })
    const from = { connector: 'chat', type: 'message', id: 'm1' }
    await store.putLinks('t1', [{ from, to: issue('99'), relation: 'blocks', source: 'connector' }])

    await run([message('m1', 'Look at ACME-1 and https://acme.test/issues/2')])
    expect((await store.links('t1', from)).map(l => [l.to.id, l.source]).sort()).toEqual([
      ['1', 'key'],
      ['2', 'url'],
      ['99', 'connector'],
    ])
    expect(await store.links('t1', issue('2'))).toHaveLength(1)

    await run([message('m1', 'Now only ACME-3')])
    expect((await store.links('t1', from)).map(l => l.to.id).sort()).toEqual(['3', '99'])

    await run([message('m1')])
    expect((await store.links('t1', from)).map(l => l.to.id)).toEqual(['99'])

    await run([message('m1', 'ACME-4')])
    await run([], [from])
    expect((await store.links('t1', from)).map(l => l.to.id)).toEqual(['99'])
    expect(await store.links('t2', from)).toEqual([])
  })

  it('does nothing with no tenant', async () => {
    const store = memoryStore()
    await linkRecords({ store, connectors, tenant: '', records: [message('m1', 'ACME-1')] })
    expect(await store.links('t1', { connector: 'chat', type: 'message', id: 'm1' })).toEqual([])
  })
})

describe('linkRecords: person rules', () => {
  const setup = () => {
    const store = memoryStore()
    const run = (
      records: MirrorRecord[],
      deleted: RecordRef[] = [],
      rules: PersonRule[] = [emailRule],
    ) => linkRecords({ store, connectors, personRules: rules, tenant: 't1', records, deleted })
    return { store, run }
  }

  it('emailRule gives a lower case key, or none', () => {
    const record = personRecord('acme', 'a')
    expect(emailRule.name).toBe('email')
    expect(emailRule.key({ type: 'person', name: 'A', email: ' Ann@Example.COM ' }, record)).toBe(
      'ann@example.com',
    )
    expect(emailRule.key({ type: 'person', name: 'A' }, record)).toBeUndefined()
    expect(emailRule.key({ type: 'person', name: 'A', email: ' ' }, record)).toBeUndefined()
  })

  it('links two people with one email in both directions', async () => {
    const { store, run } = setup()
    await run([personRecord('acme', 'a1', { email: 'ann@example.com' })])
    expect(samePerson(await store.links('t1', user('acme', 'a1')))).toEqual([])
    await run([
      personRecord('chat', 'c1', { email: 'ANN@example.com' }),
      personRecord('chat', 'c2', { email: 'bob@example.com' }),
    ])
    expect(samePerson(await store.links('t1', user('acme', 'a1')))).toEqual([
      'acme:a1>chat:c1',
      'chat:c1>acme:a1',
    ])
    expect(samePerson(await store.links('t1', user('chat', 'c2')))).toEqual([])
    expect(
      (await store.links('t1', user('chat', 'c1'))).every(link => link.source === 'rule:email'),
    ).toBe(true)
  })

  it('links each pair of three people, and the same pass twice changes nothing', async () => {
    const { store, run } = setup()
    const people = [
      personRecord('acme', 'a1', { email: 'ann@example.com' }),
      personRecord('chat', 'c1', { email: 'ann@example.com' }),
      personRecord('chat', 'c9', { email: 'ann@example.com' }),
    ]
    await run(people)
    const before = samePerson(await store.links('t1', user('chat', 'c1')))
    expect(before).toEqual([
      'acme:a1>chat:c1',
      'chat:c1>acme:a1',
      'chat:c1>chat:c9',
      'chat:c9>chat:c1',
    ])
    await run(people)
    await run([people[1]!])
    expect(samePerson(await store.links('t1', user('chat', 'c1')))).toEqual(before)
  })

  it('removes the links in both directions when the email changes, goes away, or the person is deleted', async () => {
    const { store, run } = setup()
    const three = () => [
      personRecord('acme', 'a1', { email: 'ann@example.com' }),
      personRecord('chat', 'c1', { email: 'ann@example.com' }),
      personRecord('chat', 'c9', { email: 'ann@example.com' }),
    ]
    await run(three())
    await run([personRecord('chat', 'c1', { email: 'new@example.com' })])
    expect(samePerson(await store.links('t1', user('chat', 'c1')))).toEqual([])
    expect(samePerson(await store.links('t1', user('acme', 'a1')))).toEqual([
      'acme:a1>chat:c9',
      'chat:c9>acme:a1',
    ])

    await run([personRecord('chat', 'c9')])
    expect(samePerson(await store.links('t1', user('acme', 'a1')))).toEqual([])
    expect(samePerson(await store.links('t1', user('chat', 'c9')))).toEqual([])

    await run(three())
    await run([], [user('acme', 'a1')])
    expect(await store.links('t1', user('acme', 'a1'))).toEqual([])
    expect(samePerson(await store.links('t1', user('chat', 'c1')))).toEqual([
      'chat:c1>chat:c9',
      'chat:c9>chat:c1',
    ])
    // A person who comes back gets no link to a stale key.
    await run([personRecord('acme', 'a1', { email: 'other@example.com' })])
    expect(samePerson(await store.links('t1', user('acme', 'a1')))).toEqual([])
  })

  it('keeps the tenants apart', async () => {
    const store = memoryStore()
    for (const [tenant, record] of [
      ['t1', personRecord('acme', 'a1', { email: 'ann@example.com' })],
      ['t2', personRecord('chat', 'c1', { email: 'ann@example.com' })],
    ] as const) {
      await linkRecords({ store, connectors, personRules: [emailRule], tenant, records: [record] })
    }
    expect(samePerson(await store.links('t1', user('acme', 'a1')))).toEqual([])
    expect(samePerson(await store.links('t2', user('chat', 'c1')))).toEqual([])
  })

  it('keeps the links of each rule apart and hashes the key in the index', async () => {
    const { store, run } = setup()
    const handleRule: PersonRule = { name: 'handle', key: person => person.handle }
    const rules = [emailRule, handleRule]
    await run([personRecord('acme', 'a1', { email: 'ann@example.com', handle: 'ann' })], [], rules)
    await run([personRecord('chat', 'c1', { email: 'x@example.com', handle: 'ann' })], [], rules)
    const links = await store.links('t1', user('chat', 'c1'))
    expect(links.filter(l => l.relation === 'same-person').map(l => l.source)).toEqual([
      'rule:handle',
      'rule:handle',
    ])
    const index = links.filter(l => l.relation === PERSON_KEY_RELATION)
    expect(index).toHaveLength(2)
    expect(index.map(l => l.to)).toContainEqual(personKeyRef('email', 'x@example.com'))
    expect(JSON.stringify(links)).not.toContain('example.com')
    expect(personKeyRef('email', 'a').id).toMatch(/^[0-9a-f]{64}$/)
  })

  it('ignores a record that is not a person', async () => {
    const { store, run } = setup()
    await run([message('m1', 'hello')])
    expect(await store.links('t1', { connector: 'chat', type: 'message', id: 'm1' })).toEqual([])
  })
})
