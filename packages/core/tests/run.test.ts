import { describe, expect, it, vi } from 'vitest'
import type { Approval, Policy, WriteRequest } from '../src/index.js'
import { json } from './fake.js'
import { alice, bob, connect, defaultHandler, errorOf, mallory, setup } from './setup.js'

const allow: Policy = { approveWrite: () => ({ decision: 'run' }), filterQuery: () => ({}) }
const ask: Policy = {
  approveWrite: () => ({ decision: 'ask', reason: 'A person must look.' }),
  filterQuery: () => ({}),
}

describe('biscuit.action and biscuit.actions', () => {
  it('finds an action by name and lists the meta', () => {
    const { biscuit } = setup()
    expect(biscuit.action('acme.issues.get').risk).toBe('read')
    expect(() => biscuit.action('acme.nope')).toThrowError(/was not found/)
    expect([...biscuit.connectors.keys()]).toEqual(['acme', 'chat'])
    const all = biscuit.actions()
    expect(all).toHaveLength(11)
    expect(all.every(meta => !('run' in meta))).toBe(true)
    expect(biscuit.actions({ risk: 'destructive' }).map(a => a.name)).toEqual([
      'acme.issues.delete',
    ])
    expect(biscuit.actions({ connector: 'chat' })).toEqual([])
    expect(biscuit.actions({ search: 'graphql zebra' })).toEqual([])
    expect(biscuit.actions({ search: 'MUTATION closes' }).map(a => a.name)).toEqual([
      'acme.issues.close',
    ])
  })
})

describe('biscuit.run: input', () => {
  it('refuses an invalid input with the paths, before any call', async () => {
    const { biscuit, store, calls } = setup({ policy: allow })
    await connect(store)
    const error = await errorOf(
      biscuit.run('acme.issues.create', { repo: 'a', title: '', labels: ['x', 3] }, alice),
    )
    expect(error.code).toBe('INVALID_INPUT')
    const paths = (error.details as { errors: { path: string }[] }).errors.map(e => e.path)
    expect(paths).toContain('/title')
    expect(paths).toContain('/labels/1')
    expect(error.message).toContain('/title')
    expect(calls).toHaveLength(0)
  })

  it('reports a missing key and a key that is not allowed', async () => {
    const { biscuit, store } = setup()
    await connect(store)
    const error = await errorOf(biscuit.run('acme.issues.list', { extra: 1 }, alice))
    expect(error.code).toBe('INVALID_INPUT')
    const errors = (error.details as { errors: { path: string; message: string }[] }).errors
    expect(errors.some(e => e.path === '' && e.message.includes('"repo"'))).toBe(true)
    expect(errors.some(e => e.path === '/extra')).toBe(true)
  })

  it('throws NOT_FOUND for an unknown action', async () => {
    const { biscuit } = setup()
    expect((await errorOf(biscuit.run('acme.nope', {}, alice))).code).toBe('NOT_FOUND')
  })

  it('refuses a caller with no tenant', async () => {
    const { biscuit, store } = setup({ policy: allow })
    await connect(store)
    for (const tenant of ['', '   ']) {
      const error = await errorOf(biscuit.run('acme.issues.get', { id: '1' }, { tenant }))
      expect(error.code).toBe('REFUSED')
    }
  })
})

describe('biscuit.run: reads', () => {
  it('runs a read with no policy and returns the output and the rate limit', async () => {
    const { biscuit, store, calls } = setup({
      handler: () => json({ id: '1' }, { headers: { 'x-ratelimit-remaining': '9' } }),
    })
    await connect(store)
    const result = await biscuit.run('acme.issues.get', { id: '1' }, alice)
    expect(result).toEqual({ status: 'done', output: { id: '1' }, rateLimit: { remaining: 9 } })
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer token-secret-abc123')
  })

  it('does not call approveWrite for a read', async () => {
    const approveWrite = vi.fn(() => ({ decision: 'refuse' as const, reason: 'no' }))
    const { biscuit, store } = setup({ policy: { approveWrite, filterQuery: () => ({}) } })
    await connect(store)
    await biscuit.run('acme.issues.get', { id: '1' }, alice)
    expect(approveWrite).not.toHaveBeenCalled()
  })

  it('gives the action the tenant and the settings of the connector', async () => {
    const { biscuit, store } = setup()
    await connect(store)
    const result = await biscuit.run('acme.echo', undefined, alice)
    expect(result).toEqual({
      status: 'done',
      output: { input: {}, tenant: 't1', settings: { region: 'eu' } },
    })
  })
})

describe('biscuit.run: the connection', () => {
  it('throws NO_CONNECTION when the tenant has none', async () => {
    const { biscuit, store } = setup()
    await connect(store, { tenant: 't2' })
    const error = await errorOf(biscuit.run('acme.issues.get', { id: '1' }, alice))
    expect(error.code).toBe('NO_CONNECTION')
  })

  it('uses the user connection of the caller before the install', async () => {
    const { biscuit, store, calls } = setup()
    await connect(store, {}, { accessToken: 'install-token-000' })
    await connect(store, { kind: 'user', userId: 'bob' }, { accessToken: 'bob-token-000000' })
    await connect(store, { kind: 'user', userId: 'alice' }, { accessToken: 'alice-token-0000' })
    await biscuit.run('acme.issues.get', { id: '1' }, alice)
    await biscuit.run('acme.issues.get', { id: '1' }, { tenant: 't1', userId: 'carol' })
    await biscuit.run('acme.issues.get', { id: '1' }, { tenant: 't1' })
    expect(calls.map(call => call.headers.get('authorization'))).toEqual([
      'Bearer alice-token-0000',
      'Bearer install-token-000',
      'Bearer install-token-000',
    ])
  })

  it('never uses the user connection of another person by default', async () => {
    const { biscuit, store } = setup()
    await connect(store, { kind: 'user', userId: 'bob' })
    const error = await errorOf(biscuit.run('acme.issues.get', { id: '1' }, alice))
    expect(error.code).toBe('NO_CONNECTION')
  })

  it('throws NO_CONNECTION when two installs fit and none is named', async () => {
    const { biscuit, store } = setup()
    const first = await connect(store, { account: 'team-1' })
    await connect(store, { account: 'team-2' })
    const error = await errorOf(biscuit.run('acme.issues.get', { id: '1' }, alice))
    expect(error.code).toBe('NO_CONNECTION')
    const named = await biscuit.run('acme.issues.get', { id: '1' }, alice, {
      connectionId: first.id,
    })
    expect(named.status).toBe('done')
  })

  it('refuses a named connection of another tenant, another user or another connector', async () => {
    const { biscuit, store, calls } = setup()
    const other = await connect(store, { tenant: 't2' })
    const bobs = await connect(store, { kind: 'user', userId: 'bob' })
    const chat = await connect(store, { connector: 'chat' })
    const run = (connectionId: string) =>
      errorOf(biscuit.run('acme.issues.get', { id: '1' }, alice, { connectionId }))
    expect((await run(other.id)).code).toBe('NOT_FOUND')
    expect((await run(bobs.id)).code).toBe('REFUSED')
    expect((await run(chat.id)).code).toBe('NO_CONNECTION')
    expect((await run('missing')).code).toBe('NOT_FOUND')
    expect(calls).toHaveLength(0)
  })

  it('lets the policy pick, and checks what it picked', async () => {
    const { store, biscuit, calls } = setup({
      policy: {
        ...allow,
        pickConnection: (connections, _action, caller) =>
          caller.userId === 'alice' ? connections.find(c => c.userId === 'bob') : undefined,
      },
    })
    await connect(store, {}, { accessToken: 'install-token-000' })
    await connect(store, { kind: 'user', userId: 'bob' }, { accessToken: 'bob-token-000000' })
    await biscuit.run('acme.issues.get', { id: '1' }, alice)
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer bob-token-000000')

    const foreign = await connect(store, { tenant: 't2' })
    const bad = setup({ store, policy: { ...allow, pickConnection: () => foreign } })
    const error = await errorOf(bad.biscuit.run('acme.issues.get', { id: '1' }, alice))
    expect(error.code).toBe('NO_CONNECTION')
    expect(bad.calls).toHaveLength(0)
  })

  it('checks the identities of the action', async () => {
    const { biscuit, store, calls } = setup({ policy: allow })
    const own = await connect(store, { kind: 'user', userId: 'alice' })
    const none = await errorOf(biscuit.run('acme.issues.delete', { id: '1' }, alice))
    expect(none.code).toBe('NO_CONNECTION')
    const named = await errorOf(
      biscuit.run('acme.issues.delete', { id: '1' }, alice, { connectionId: own.id }),
    )
    expect(named.code).toBe('NO_CONNECTION')
    expect(calls).toHaveLength(0)
    await connect(store)
    expect((await biscuit.run('acme.issues.delete', { id: '1' }, alice)).status).toBe('done')
  })

  it('throws NEEDS_REAUTH for a connection that needs a new grant', async () => {
    const { biscuit, store } = setup()
    await connect(store, { status: 'needs-reauth' })
    expect((await errorOf(biscuit.run('acme.issues.get', { id: '1' }, alice))).code).toBe(
      'NEEDS_REAUTH',
    )
  })
})

describe('biscuit.run: writes fail closed', () => {
  it.each(['production', 'development'] as const)(
    'throws NO_POLICY for a write with no policy, in %s mode',
    async mode => {
      const { biscuit, store, calls } = setup({ mode })
      await connect(store)
      for (const [name, input] of [
        ['acme.issues.create', { repo: 'a', title: 'x' }],
        ['acme.issues.delete', { id: '1' }],
        ['acme.messages.post', { channel: 'c', text: 'x' }],
      ] as const) {
        expect((await errorOf(biscuit.run(name, input, alice))).code).toBe('NO_POLICY')
      }
      expect(calls).toHaveLength(0)
    },
  )

  it('throws REFUSED when the policy refuses', async () => {
    const { biscuit, store, calls } = setup({
      policy: { ...allow, approveWrite: () => ({ decision: 'refuse', reason: 'Not on Fridays.' }) },
    })
    await connect(store)
    const error = await errorOf(biscuit.run('acme.issues.create', { repo: 'a', title: 'x' }, alice))
    expect(error.code).toBe('REFUSED')
    expect(error.message).toContain('Not on Fridays.')
    expect(calls).toHaveLength(0)
  })

  it('refuses when the policy gives no valid answer or throws', async () => {
    const odd = setup({ policy: { ...allow, approveWrite: () => ({ decision: 'yes' }) as never } })
    await connect(odd.store)
    const input = { repo: 'a', title: 'x' }
    expect((await errorOf(odd.biscuit.run('acme.issues.create', input, alice))).code).toBe(
      'REFUSED',
    )
    const none = setup({ policy: { ...allow, approveWrite: () => undefined as never } })
    await connect(none.store)
    expect((await errorOf(none.biscuit.run('acme.issues.create', input, alice))).code).toBe(
      'REFUSED',
    )
    const throws = setup({
      policy: {
        ...allow,
        approveWrite: () => {
          throw new Error('policy down')
        },
      },
    })
    await connect(throws.store)
    expect((await errorOf(throws.biscuit.run('acme.issues.create', input, alice))).message).toBe(
      'policy down',
    )
    expect([...odd.calls, ...none.calls, ...throws.calls]).toHaveLength(0)
  })

  it('gives the policy the action, the input, the connection and the caller, then runs', async () => {
    const seen: WriteRequest[] = []
    const { biscuit, store, calls } = setup({
      policy: {
        ...allow,
        approveWrite: request => {
          seen.push(request)
          return { decision: 'run' }
        },
      },
    })
    const connection = await connect(store)
    const result = await biscuit.run('acme.issues.create', { repo: 'a', title: 'Bug' }, alice)
    expect(result).toEqual({ status: 'done', output: { id: '101', title: 'Bug' } })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.action.name).toBe('acme.issues.create')
    expect(seen[0]!.action.risk).toBe('write')
    expect('run' in seen[0]!.action).toBe(false)
    expect(seen[0]!.input).toEqual({ repo: 'a', title: 'Bug' })
    expect(seen[0]!.connection.id).toBe(connection.id)
    expect(seen[0]!.caller).toEqual(alice)
    expect(calls).toHaveLength(1)
  })
})

describe('approvals', () => {
  async function pending(extra: Parameters<typeof setup>[0] = {}) {
    const harness = setup({ policy: ask, ...extra })
    const connection = await connect(harness.store)
    const result = await harness.biscuit.run(
      'acme.messages.post',
      { channel: 'C1', text: 'hello' },
      alice,
    )
    if (result.status !== 'pending') throw new Error('Expected a pending approval.')
    return { ...harness, connection, approval: result.approval }
  }

  it('stores an approval and runs nothing when the policy says ask', async () => {
    const { approval, calls, connection, biscuit } = await pending()
    expect(calls).toHaveLength(0)
    expect(approval).toMatchObject({
      tenant: 't1',
      action: 'acme.messages.post',
      input: { channel: 'C1', text: 'hello' },
      connectionId: connection.id,
      caller: alice,
      risk: 'public',
      reason: 'A person must look.',
      state: 'pending',
      createdAt: '2026-12-11T00:00:00.000Z',
    })
    expect(await biscuit.approvals.get(alice, approval.id)).toEqual(approval)
    expect(await biscuit.approvals.list(bob)).toEqual([approval])
    expect(await biscuit.approvals.list(bob, { state: 'approved' })).toEqual([])
  })

  it('runs the stored action with the stored input after approval, and records the result', async () => {
    const { approval, calls, biscuit } = await pending()
    const done = await biscuit.approvals.approve(approval.id, bob)
    expect(done).toMatchObject({
      state: 'approved',
      decidedBy: 'bob',
      decidedAt: '2026-12-11T00:00:00.000Z',
      result: { ok: true, ts: '1.2' },
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url.pathname).toBe('/v1/messages')
    expect(calls[0]!.body).toEqual({ channel: 'C1', text: 'hello' })
    expect((await biscuit.approvals.get(alice, approval.id)).state).toBe('approved')
  })

  it('does not ask the policy again at approval', async () => {
    const approveWrite = vi.fn(() => ({ decision: 'ask' as const }))
    const { approval, biscuit } = await pending({ policy: { ...ask, approveWrite } })
    await biscuit.approvals.approve(approval.id, bob)
    expect(approveWrite).toHaveBeenCalledTimes(1)
  })

  it('runs one time only for two approvals in sequence', async () => {
    const { approval, calls, biscuit } = await pending()
    await biscuit.approvals.approve(approval.id, bob)
    const again = await errorOf(biscuit.approvals.approve(approval.id, bob))
    expect(again.code).toBe('REFUSED')
    expect(calls).toHaveLength(1)
  })

  it('runs one time only for two approvals at the same time', async () => {
    const { approval, calls, biscuit } = await pending()
    const results = await Promise.allSettled([
      biscuit.approvals.approve(approval.id, bob),
      biscuit.approvals.approve(approval.id, alice),
    ])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(calls).toHaveLength(1)
  })

  it('runs one time only for two processes on one store', async () => {
    const first = await pending()
    const second = setup({ store: first.store, policy: ask })
    // Both read "pending" before either writes: the claim in the store decides.
    const slow = { ...first.store }
    const stale: Approval = (await first.store.getApproval('t1', first.approval.id))!
    slow.getApproval = async () => stale
    const third = setup({ store: slow, policy: ask })
    await second.biscuit.approvals.approve(first.approval.id, bob)
    const error = await errorOf(third.biscuit.approvals.approve(first.approval.id, bob))
    expect(error.code).toBe('REFUSED')
    expect(second.calls).toHaveLength(1)
    expect(third.calls).toHaveLength(0)
  })

  it('reads the decision again when an approve wins the race with an expiry', async () => {
    const first = await pending({ approvalTtlSeconds: 60 })
    const id = first.approval.id
    const stale: Approval = (await first.store.getApproval('t1', id))!
    await first.biscuit.approvals.approve(id, bob)
    // A second process read "pending" before the approve. Now the approval looks too old.
    let reads = 0
    const slow = { ...first.store }
    slow.getApproval = async (tenant, approvalId) =>
      reads++ === 0 ? stale : first.store.getApproval(tenant, approvalId)
    const second = setup({ store: slow, policy: ask, approvalTtlSeconds: 60 })
    second.clock.time = first.clock.time + 61_000
    // The store refuses approved → expired. The runtime reads again and does not fail.
    expect(await second.biscuit.approvals.get(alice, id)).toMatchObject({
      state: 'approved',
      decidedBy: 'bob',
    })
    slow.listApprovals = async () => [stale]
    expect((await second.biscuit.approvals.list(alice)).map(item => item.state)).toEqual([
      'approved',
    ])
    expect((await first.store.getApproval('t1', id))?.state).toBe('approved')
    expect(first.calls).toHaveLength(1)
    expect(second.calls).toHaveLength(0)
  })

  it('does not hide another error of the store when an approval expires', async () => {
    const first = await pending({ approvalTtlSeconds: 60 })
    const broken = { ...first.store }
    broken.updateApproval = async () => {
      throw new Error('The database is down.')
    }
    const second = setup({ store: broken, policy: ask, approvalTtlSeconds: 60 })
    second.clock.time = first.clock.time + 61_000
    const error = await errorOf(second.biscuit.approvals.get(alice, first.approval.id))
    expect(error.message).toBe('The database is down.')
  })

  it('refuses a decision that the store rejects, when the claim did not stop it', async () => {
    const first = await pending()
    const id = first.approval.id
    const stale: Approval = (await first.store.getApproval('t1', id))!
    await first.biscuit.approvals.approve(id, bob)
    // A store with a lost claim, and one stale read: only the compare-and-set is left.
    for (const decide of ['approve', 'reject'] as const) {
      let reads = 0
      const slow = { ...first.store }
      slow.claimDelivery = async () => true
      slow.getApproval = async (tenant, approvalId) =>
        reads++ === 0 ? stale : first.store.getApproval(tenant, approvalId)
      const second = setup({ store: slow, policy: ask })
      const error = await errorOf(second.biscuit.approvals[decide](id, alice))
      expect(error.code).toBe('REFUSED')
      expect(error.message).toContain('is approved')
      expect(second.calls).toHaveLength(0)
    }
    expect(await first.store.getApproval('t1', id)).toMatchObject({
      state: 'approved',
      decidedBy: 'bob',
    })
    expect(first.calls).toHaveLength(1)
  })

  it('cannot run an expired approval', async () => {
    const { approval, calls, biscuit, clock } = await pending({ approvalTtlSeconds: 60 })
    clock.time += 61_000
    const error = await errorOf(biscuit.approvals.approve(approval.id, bob))
    expect(error.code).toBe('REFUSED')
    expect(error.message).toContain('expired')
    expect(calls).toHaveLength(0)
    expect((await biscuit.approvals.get(alice, approval.id)).state).toBe('expired')
    expect(await biscuit.approvals.list(alice, { state: 'pending' })).toEqual([])
    expect((await errorOf(biscuit.approvals.reject(approval.id, bob))).code).toBe('REFUSED')
  })

  it('rejects, and a rejected approval cannot run', async () => {
    const { approval, calls, biscuit } = await pending()
    const rejected = await biscuit.approvals.reject(approval.id, bob, 'Wrong channel.')
    expect(rejected).toMatchObject({ state: 'rejected', decidedBy: 'bob', error: 'Wrong channel.' })
    expect((await errorOf(biscuit.approvals.approve(approval.id, bob))).code).toBe('REFUSED')
    expect((await errorOf(biscuit.approvals.reject(approval.id, bob))).code).toBe('REFUSED')
    expect(calls).toHaveLength(0)
  })

  it('hides an approval from another tenant', async () => {
    const { approval, calls, biscuit } = await pending()
    expect((await errorOf(biscuit.approvals.get(mallory, approval.id))).code).toBe('NOT_FOUND')
    expect((await errorOf(biscuit.approvals.approve(approval.id, mallory))).code).toBe('NOT_FOUND')
    expect((await errorOf(biscuit.approvals.reject(approval.id, mallory))).code).toBe('NOT_FOUND')
    expect(await biscuit.approvals.list(mallory)).toEqual([])
    expect((await errorOf(biscuit.approvals.list({ tenant: '' }))).code).toBe('REFUSED')
    expect(calls).toHaveLength(0)
    expect((await biscuit.approvals.get(alice, approval.id)).state).toBe('pending')
  })

  it('records the error, with no token, when the action fails', async () => {
    const { approval, biscuit } = await pending({
      handler: () => json({ message: 'boom token-secret-abc123' }, { status: 422 }),
    })
    const failed = await biscuit.approvals.approve(approval.id, bob)
    expect(failed.state).toBe('failed')
    expect(failed.error).toContain('returned 422')
    expect(JSON.stringify(failed)).not.toContain('token-secret-abc123')
    expect((await errorOf(biscuit.approvals.approve(approval.id, bob))).code).toBe('REFUSED')
  })

  it('fails the approval when the connection is gone', async () => {
    const { approval, biscuit, store, connection, calls } = await pending()
    await store.removeConnection('t1', connection.id)
    const failed = await biscuit.approvals.approve(approval.id, bob)
    expect(failed.state).toBe('failed')
    expect(failed.error).toContain('is gone')
    expect(calls).toHaveLength(0)
  })

  it('uses the default handler', () => {
    expect(defaultHandler).toBeTypeOf('function')
  })
})
