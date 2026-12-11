import { describe, expect, it, vi } from 'vitest'
import type { Policy, Query } from '../src/index.js'
import { issueRecord } from './fake.js'
import { alice, connect, errorOf, mallory, setup } from './setup.js'

const open: Policy = { approveWrite: () => ({ decision: 'run' }), filterQuery: () => ({}) }

async function seeded(options: Parameters<typeof setup>[0] = {}) {
  const harness = setup(options)
  const one = await connect(harness.store)
  const two = await connect(harness.store, { tenant: 't2', account: 'team-9' })
  await harness.store.applyChanges(one, [
    { op: 'upsert', record: issueRecord('1') },
    { op: 'upsert', record: issueRecord('2', { scope: 'repo-b' }) },
  ])
  await harness.store.applyChanges(two, [{ op: 'upsert', record: issueRecord('3') }])
  await harness.store.putLinks('t1', [
    {
      from: { connector: 'acme', type: 'issue', id: '1' },
      to: { connector: 'acme', type: 'issue', id: '2' },
      relation: 'mentions',
      source: 'key',
    },
  ])
  return { ...harness, one, two }
}

const ids = (page: { records: readonly { id: string }[] }) => page.records.map(r => r.id).sort()
const ref = (id: string) => ({ connector: 'acme', type: 'issue', id })

describe('biscuit.query, get and links', () => {
  it('throws NO_POLICY in production mode with no policy', async () => {
    const { biscuit } = await seeded()
    expect(biscuit.mode).toBe('production')
    expect((await errorOf(biscuit.query({}, alice))).code).toBe('NO_POLICY')
    expect((await errorOf(biscuit.get(ref('1'), alice))).code).toBe('NO_POLICY')
    expect((await errorOf(biscuit.links(ref('1'), alice))).code).toBe('NO_POLICY')
  })

  it('shows the tenant of the caller, and only that, in development mode with no policy', async () => {
    const { biscuit } = await seeded({ mode: 'development' })
    expect(ids(await biscuit.query({}, alice))).toEqual(['1', '2'])
    expect(ids(await biscuit.query({}, mallory))).toEqual(['3'])
    expect(await biscuit.get(ref('3'), alice)).toBeUndefined()
    expect((await biscuit.get(ref('3'), mallory))?.tenant).toBe('t2')
  })

  it('refuses a caller with no tenant, in each mode', async () => {
    for (const mode of ['production', 'development'] as const) {
      const { biscuit } = await seeded({ mode, policy: mode === 'production' ? open : undefined })
      for (const caller of [{ tenant: '' }, { tenant: ' ' }, {} as never]) {
        expect((await errorOf(biscuit.query({}, caller))).code).toBe('REFUSED')
        expect((await errorOf(biscuit.get(ref('1'), caller))).code).toBe('REFUSED')
        expect((await errorOf(biscuit.links(ref('1'), caller))).code).toBe('REFUSED')
      }
    }
  })

  it('throws REFUSED when the policy refuses', async () => {
    const { biscuit } = await seeded({ policy: { ...open, filterQuery: () => 'refuse' } })
    expect((await errorOf(biscuit.query({}, alice))).code).toBe('REFUSED')
    expect((await errorOf(biscuit.get(ref('1'), alice))).code).toBe('REFUSED')
  })

  it('refuses when the policy gives no valid answer', async () => {
    const { biscuit } = await seeded({ policy: { ...open, filterQuery: () => undefined as never } })
    expect((await errorOf(biscuit.query({}, alice))).code).toBe('REFUSED')
  })

  it('calls filterQuery first and passes its visibility to the store', async () => {
    const filterQuery = vi.fn((_query: Query) => ({ scopes: { acme: ['repo-a'] } }))
    const { biscuit } = await seeded({ policy: { ...open, filterQuery } })
    const query = { type: 'issue' }
    expect(ids(await biscuit.query(query, alice))).toEqual(['1'])
    expect(filterQuery).toHaveBeenCalledWith(query, alice)
    expect(await biscuit.get(ref('2'), alice)).toBeUndefined()
    expect((await biscuit.get(ref('1'), alice))?.id).toBe('1')
  })

  it('limits by the connections that the policy names', async () => {
    const { biscuit, one } = await seeded({
      policy: { ...open, filterQuery: () => ({ connections: ['other'] }) },
    })
    expect(ids(await biscuit.query({}, alice))).toEqual([])
    const visible = await seeded({ policy: open })
    expect(ids(await visible.biscuit.query({}, alice))).toEqual(['1', '2'])
    expect(one.tenant).toBe('t1')
  })

  it('drops a row of another tenant, even from a store that returns it', async () => {
    const { store, two } = await seeded()
    const leaky = { ...store, query: async () => store.query(two.tenant, {}, {}) }
    const { biscuit } = setup({ store: leaky, policy: open })
    expect(ids(await biscuit.query({}, alice))).toEqual([])
  })

  it('returns the links of a record that the caller can see', async () => {
    const { biscuit } = await seeded({ policy: open })
    const links = await biscuit.links(ref('1'), alice)
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({ to: ref('2'), relation: 'mentions' })
    expect(await biscuit.links(ref('2'), alice)).toHaveLength(1)
    expect(await biscuit.links(ref('1'), mallory)).toEqual([])
  })

  it('hides a link when the caller cannot see one end', async () => {
    const { biscuit } = await seeded({
      policy: { ...open, filterQuery: () => ({ scopes: { acme: ['repo-a'] } }) },
    })
    expect(await biscuit.links(ref('1'), alice)).toEqual([])
    expect(await biscuit.links(ref('2'), alice)).toEqual([])
  })
})
