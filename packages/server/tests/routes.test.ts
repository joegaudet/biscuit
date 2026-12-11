import { BiscuitError } from '@biscuit-ts/core'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../src/index.js'
import { issueRecord } from './fake.js'
import {
  adminA,
  alice,
  bob,
  call,
  isAdmin,
  PASTED_TOKEN,
  EXTRA_SECRET,
  ACCESS_TOKEN,
  rig,
  scanned,
} from './helpers.js'

const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(name =>
  vi.spyOn(console, name),
)

afterAll(() => {
  // The server writes no log at all, so no log can hold a token (NFR-1).
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
  expect(scanned.count).toBeGreaterThan(80)
})

describe('meta routes', () => {
  it('answers /health with no caller', async () => {
    const { handler } = rig()
    const out = await call(handler, 'GET', '/health')
    expect(out.status).toBe(200)
    expect(out.body).toEqual({ status: 'ok' })
    expect(out.headers.get('cache-control')).toBe('no-store')
  })

  it('serves the OpenAPI document with the public URL', async () => {
    const { handler } = rig()
    const out = await call(handler, 'GET', '/openapi.json')
    expect(out.body.openapi).toBe('3.1.0')
    expect(out.body.servers).toEqual([{ url: 'http://app.test/biscuit' }])
  })

  it('answers 404 and 405 as problems', async () => {
    const { handler } = rig()
    const missing = await call(handler, 'GET', '/nope', { as: alice })
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-type')).toContain('application/problem+json')
    expect(missing.body.code).toBe('NOT_FOUND')

    const outside = await call(handler, 'GET', 'http://app.test/other/health')
    expect(outside.status).toBe(404)
    const prefix = await call(handler, 'GET', 'http://app.test/biscuits/health')
    expect(prefix.status).toBe(404)

    const method = await call(handler, 'DELETE', '/health')
    expect(method.status).toBe(405)
    expect(method.headers.get('allow')).toBe('GET, OPTIONS')
    expect(method.body.code).toBe('METHOD_NOT_ALLOWED')

    const malformed = await call(handler, 'GET', '/actions/%E0%A4%A', { as: alice })
    expect(malformed.status).toBe(400)
  })

  it('uses another base path', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({ basePath: '/api/b/' })
    expect(handler.basePath).toBe('/api/b')
    expect((await call(handler, 'GET', 'http://app.test/api/b/health')).status).toBe(200)
    expect((await call(handler, 'GET', 'http://app.test/biscuit/health')).status).toBe(404)
  })

  it('refuses bad options', () => {
    const { handlerWith } = rig()
    expect(() => handlerWith({ publicUrl: 'not a url' })).toThrow(BiscuitError)
    expect(() => handlerWith({ sessionSecret: 'short' })).toThrow(BiscuitError)
    expect(() => handlerWith({ cors: { origins: ['nope'] } })).toThrow(BiscuitError)
  })
})

describe('authentication', () => {
  it('answers 401 on each caller route with no caller', async () => {
    const { handler } = rig()
    const callerRoutes = routes.filter(route => route.auth === 'caller')
    expect(callerRoutes.length).toBe(16)
    for (const route of callerRoutes) {
      const path = route.path.replaceAll(/\{[^}]+\}/g, 'x')
      const out = await call(handler, route.method, path, {
        ...(route.method === 'POST' ? { body: {} } : {}),
      })
      expect(out.status, `${route.method} ${route.path}`).toBe(401)
      expect(out.body.code).toBe('UNAUTHENTICATED')
    }
  })

  it('answers 401 for a caller with no tenant', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({ authenticate: () => ({ tenant: ' ' }) })
    expect((await call(handler, 'GET', '/connectors')).status).toBe(401)
  })

  it('answers 500 with no detail when authenticate throws', async () => {
    const { handlerWith, errors } = rig()
    const handler = handlerWith({
      authenticate: () => {
        throw new Error(`db down, token ${ACCESS_TOKEN}`)
      },
    })
    const out = await call(handler, 'GET', '/connectors')
    expect(out.status).toBe(500)
    expect(out.body.code).toBe('INTERNAL')
    expect(out.body.detail).toBe('The server could not handle the request.')
    expect(errors).toHaveLength(1)
  })
})

describe('connectors and actions', () => {
  it('lists the connectors with counts', async () => {
    const { handler, connect } = rig()
    await connect(alice)
    await connect(bob)
    const out = await call(handler, 'GET', '/connectors', { as: alice })
    expect(out.status).toBe(200)
    const acme = out.body.connectors.find((item: { id: string }) => item.id === 'acme')
    expect(acme).toMatchObject({
      id: 'acme',
      name: 'Acme',
      actions: 11,
      types: 2,
      nativeTypes: [
        { name: 'issue', title: 'Issue', shared: 'work-item' },
        { name: 'user', title: 'User', shared: 'person' },
      ],
      connections: 1,
      webhooks: true,
      webhookUrl: 'http://app.test/biscuit/webhooks/acme',
      callbackUrl: 'http://app.test/biscuit/connections/acme/callback',
    })
    expect(acme.risks).toEqual({ read: 5, write: 4, destructive: 1, public: 1 })
    expect(acme.auth).toEqual([
      { index: 0, type: 'oauth2', kind: 'user', flow: 'redirect' },
      { index: 1, type: 'token', kind: 'install', label: 'Bot token', flow: 'token' },
      { index: 2, type: 'custom', kind: 'install', label: 'App install', flow: 'redirect' },
    ])
    const chat = out.body.connectors.find((item: { id: string }) => item.id === 'chat')
    expect(chat).toMatchObject({ actions: 0, connections: 0, webhooks: false })
    expect(chat.webhookUrl).toBeUndefined()
    expect(chat.callbackUrl).toBeUndefined()
  })

  it('pages the actions', async () => {
    const { handler } = rig()
    const first = await call(handler, 'GET', '/actions?limit=4', { as: alice })
    expect(first.body.actions).toHaveLength(4)
    expect(first.body.total).toBe(11)
    expect(first.body.actions[0].run).toBeUndefined()
    expect(first.body.actions[0].method).toBeUndefined()
    const names: string[] = first.body.actions.map((action: { name: string }) => action.name)
    let cursor: string | undefined = first.body.cursor
    while (cursor !== undefined) {
      const page = await call(handler, 'GET', `/actions?limit=4&cursor=${cursor}`, { as: alice })
      names.push(...page.body.actions.map((action: { name: string }) => action.name))
      cursor = page.body.cursor
    }
    expect(names).toHaveLength(11)
    expect(new Set(names).size).toBe(11)
  })

  it('filters the actions', async () => {
    const { handler } = rig()
    const risky = await call(handler, 'GET', '/actions?connector=acme&risk=destructive', {
      as: alice,
    })
    expect(risky.body.actions.map((action: { name: string }) => action.name)).toEqual([
      'acme.issues.delete',
    ])
    const found = await call(handler, 'GET', '/actions?search=post%20message', { as: alice })
    expect(found.body.actions.map((action: { name: string }) => action.name)).toEqual([
      'acme.messages.post',
    ])
    expect((await call(handler, 'GET', '/actions?connector=chat', { as: alice })).body.total).toBe(
      0,
    )
  })

  it('refuses bad list parameters', async () => {
    const { handler } = rig()
    for (const query of ['risk=bad', 'limit=0', 'limit=201', 'limit=x', 'cursor=abc']) {
      const out = await call(handler, 'GET', `/actions?${query}`, { as: alice })
      expect(out.status, query).toBe(400)
      expect(out.body.code).toBe('INVALID_INPUT')
    }
  })

  it('gets one action', async () => {
    const { handler } = rig()
    const out = await call(handler, 'GET', '/actions/acme.issues.create', { as: alice })
    expect(out.body.action).toMatchObject({ name: 'acme.issues.create', risk: 'write' })
    expect(out.body.action.input.required).toEqual(['repo', 'title'])
    const missing = await call(handler, 'GET', '/actions/acme.nope.nope', { as: alice })
    expect(missing.status).toBe(404)
    expect(missing.body.code).toBe('NOT_FOUND')
  })
})

describe('POST /actions/:name/run', () => {
  it('runs a read action for the tenant of the caller', async () => {
    const { handler, connect } = rig()
    await connect(alice)
    const out = await call(handler, 'POST', '/actions/acme.echo/run', {
      as: alice,
      body: { input: { a: 1 } },
    })
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({ status: 'done', output: { input: { a: 1 }, tenant: 'org-a' } })
  })

  it('runs a write that the policy allows, with the token of the connection', async () => {
    const { handler, connect, calls } = rig()
    const connection = await connect(alice)
    const out = await call(handler, 'POST', '/actions/acme.issues.create/run', {
      as: alice,
      body: { input: { repo: 'a', title: 'Bug' }, connectionId: connection.id },
    })
    expect(out.status).toBe(200)
    expect(out.body).toEqual({ status: 'done', output: { id: '77', title: 'Bug' } })
    expect(calls.at(-1)?.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
  })

  it('answers 202 with the approval when the policy asks', async () => {
    const { handler, connect, calls } = rig()
    await connect(alice)
    const out = await call(handler, 'POST', '/actions/acme.messages.post/run', {
      as: alice,
      body: { input: { channel: 'C1', text: 'Hi' } },
    })
    expect(out.status).toBe(202)
    expect(out.body.status).toBe('pending')
    expect(out.body.approval).toMatchObject({ state: 'pending', risk: 'public', tenant: 'org-a' })
    expect(calls).toHaveLength(0)
  })

  it('maps each failure to a problem', async () => {
    const { handler, connect } = rig()
    const none = await call(handler, 'POST', '/actions/acme.echo/run', { as: alice, body: {} })
    expect(none.status).toBe(409)
    expect(none.body.code).toBe('NO_CONNECTION')

    await connect(alice)
    await connect(adminA, 'install')
    const refused = await call(handler, 'POST', '/actions/acme.issues.delete/run', {
      as: adminA,
      body: { input: { id: '1' } },
    })
    expect(refused.status).toBe(403)
    expect(refused.body).toMatchObject({ code: 'REFUSED' })
    expect(refused.body.detail).toContain('No deletes.')

    const invalid = await call(handler, 'POST', '/actions/acme.issues.create/run', {
      as: alice,
      body: { input: { repo: 'a', title: '' } },
    })
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('INVALID_INPUT')
    expect(invalid.body.errors[0].path).toBe('/title')

    const unknown = await call(handler, 'POST', '/actions/acme.x.y/run', { as: alice, body: {} })
    expect(unknown.status).toBe(404)

    const notJson = await call(handler, 'POST', '/actions/acme.echo/run', {
      as: alice,
      raw: '{nope',
      headers: { 'content-type': 'application/json' },
    })
    expect(notJson.status).toBe(400)

    const form = await call(handler, 'POST', '/actions/acme.echo/run', {
      as: alice,
      raw: 'input=1',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    })
    expect(form.status).toBe(415)
    expect(form.body.code).toBe('UNSUPPORTED_MEDIA_TYPE')

    const extra = await call(handler, 'POST', '/actions/acme.echo/run', {
      as: alice,
      body: { input: {}, more: 1 },
    })
    expect(extra.status).toBe(400)
  })

  it('maps upstream failures, and keeps the token out', async () => {
    const { handler, connect } = rig(
      {},
      {
        upstream: call => {
          if (call.url.pathname === '/v1/issues/500') {
            return new Response(`boom ${ACCESS_TOKEN}`, { status: 418 })
          }
          if (call.url.pathname === '/v1/issues/429') {
            return new Response('slow down', { status: 429, headers: { 'retry-after': '7200' } })
          }
          if (call.url.pathname === '/v1/issues/401') return new Response('no', { status: 401 })
          return undefined
        },
      },
    )
    await connect(alice)
    const run = (id: string) =>
      call(handler, 'POST', '/actions/acme.issues.get/run', { as: alice, body: { input: { id } } })

    const upstream = await run('500')
    expect(upstream.status).toBe(502)
    expect(upstream.body).toMatchObject({ code: 'UPSTREAM', upstreamStatus: 418 })

    const limited = await run('429')
    expect(limited.status).toBe(429)
    expect(limited.body.code).toBe('RATE_LIMITED')
    expect(limited.body.rateLimit.remaining).toBe(0)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(7000)

    const reauth = await run('401')
    expect(reauth.status).toBe(409)
    expect(reauth.body.code).toBe('NEEDS_REAUTH')
  })

  it('refuses a write with no policy (fail closed)', async () => {
    const { handler, connect, calls } = rig({}, { policy: undefined })
    await connect(alice)
    const out = await call(handler, 'POST', '/actions/acme.issues.create/run', {
      as: alice,
      body: { input: { repo: 'a', title: 'Bug' } },
    })
    expect(out.status).toBe(403)
    expect(out.body.code).toBe('NO_POLICY')
    expect(calls).toHaveLength(0)
  })

  it('refuses a body that is too large', async () => {
    const { handlerWith, connect } = rig()
    await connect(alice)
    const handler = handlerWith({ maxBodyBytes: 64 })
    const out = await call(handler, 'POST', '/actions/acme.echo/run', {
      as: alice,
      body: { input: { text: 'x'.repeat(200) } },
    })
    expect(out.status).toBe(413)
  })
})

describe('the mirror: query, records, links', () => {
  async function seeded() {
    const made = rig()
    const a = await made.connect(alice)
    const b = await made.connect(bob)
    await made.biscuit.apply(a, [
      { op: 'upsert', record: issueRecord('1') },
      { op: 'upsert', record: issueRecord('2', { text: 'See ACME-1 for the cause.' }) },
    ])
    await made.biscuit.apply(b, [{ op: 'upsert', record: issueRecord('9') }])
    return made
  }

  it('queries only the tenant of the caller', async () => {
    const { handler } = await seeded()
    const a = await call(handler, 'POST', '/query', { as: alice, body: { type: 'issue' } })
    expect(a.status).toBe(200)
    expect(a.body.records.map((record: { id: string }) => record.id).sort()).toEqual(['1', '2'])
    const b = await call(handler, 'POST', '/query', { as: bob, body: { type: 'issue' } })
    expect(b.body.records.map((record: { id: string }) => record.id)).toEqual(['9'])
    const shared = await call(handler, 'POST', '/query', {
      as: alice,
      body: { type: 'work-item', shared: true, limit: 1 },
    })
    expect(shared.body.records).toHaveLength(1)
    expect(shared.body.cursor).toBeTypeOf('string')
  })

  it('refuses a query that is not valid, or that the policy refuses', async () => {
    const { handler, handlerWith } = await seeded()
    for (const body of [{ limit: 'x' }, { nope: 1 }, { linkedTo: { connector: 'acme' } }, []]) {
      const out = await call(handler, 'POST', '/query', { as: alice, body })
      expect(out.status).toBe(400)
      expect(out.body.code).toBe('INVALID_INPUT')
    }
    expect((await call(handler, 'POST', '/query', { as: alice })).status).toBe(400)
    const blocked = handlerWith({
      authenticate: () => ({ tenant: 'org-a', userId: 'x', claims: { blocked: true } }),
    })
    const out = await call(blocked, 'POST', '/query', { body: {} })
    expect(out.status).toBe(403)
    expect(out.body.code).toBe('REFUSED')
  })

  it('refuses a query with no policy in production mode', async () => {
    const { handler } = rig({}, { policy: undefined })
    const out = await call(handler, 'POST', '/query', { as: alice, body: {} })
    expect(out.status).toBe(403)
    expect(out.body.code).toBe('NO_POLICY')
  })

  it('gets a record, and hides it from another tenant', async () => {
    const { handler } = await seeded()
    const out = await call(handler, 'GET', '/records/acme/issue/1', { as: alice })
    expect(out.status).toBe(200)
    expect(out.body.record).toMatchObject({ id: '1', tenant: 'org-a', title: 'Issue 1' })
    const other = await call(handler, 'GET', '/records/acme/issue/1', { as: bob })
    expect(other.status).toBe(404)
    expect((await call(handler, 'GET', '/records/acme/issue/9', { as: alice })).status).toBe(404)
  })

  it('gets the links of a record', async () => {
    const { handler } = await seeded()
    const out = await call(handler, 'GET', '/records/acme/issue/2/links', { as: alice })
    expect(out.body.links).toEqual([
      {
        from: { connector: 'acme', type: 'issue', id: '2' },
        to: { connector: 'acme', type: 'issue', id: '1' },
        relation: 'mentions',
        source: 'key',
      },
    ])
    const other = await call(handler, 'GET', '/records/acme/issue/2/links', { as: bob })
    expect(other.body.links).toEqual([])
  })

  it('decodes an id with a slash', async () => {
    const made = rig()
    const a = await made.connect(alice)
    await made.biscuit.apply(a, [{ op: 'upsert', record: issueRecord('a/b c') }])
    const out = await call(made.handler, 'GET', '/records/acme/issue/a%2Fb%20c', { as: alice })
    expect(out.body.record.id).toBe('a/b c')
  })
})

describe('approvals', () => {
  async function pending(options = {}) {
    const made = rig(options)
    await made.connect(alice)
    const out = await call(made.handler, 'POST', '/actions/acme.messages.post/run', {
      as: alice,
      body: { input: { channel: 'C1', text: 'Hi' } },
    })
    return { ...made, id: out.body.approval.id as string }
  }

  it('answers 403 on approve and reject with no canApprove hook', async () => {
    const { handler, id, calls } = await pending()
    for (const who of [alice, adminA]) {
      const approve = await call(handler, 'POST', `/approvals/${id}/approve`, { as: who })
      // The requester gets 403. Another user cannot see the approval at all.
      expect(approve.status).toBe(who === alice ? 403 : 404)
      const reject = await call(handler, 'POST', `/approvals/${id}/reject`, { as: who, body: {} })
      expect(reject.status).toBe(who === alice ? 403 : 404)
    }
    expect((await call(handler, 'POST', `/approvals/${id}/approve`, { as: alice })).body.code).toBe(
      'FORBIDDEN',
    )
    expect(calls).toHaveLength(0)
    const still = await call(handler, 'GET', `/approvals/${id}`, { as: alice })
    expect(still.body.approval.state).toBe('pending')
  })

  it('shows an approval to its requester and to an approver only', async () => {
    const { handler, id } = await pending({ canApprove: isAdmin })
    const carol = { tenant: 'org-a', userId: 'carol' }
    expect((await call(handler, 'GET', `/approvals/${id}`, { as: alice })).status).toBe(200)
    expect((await call(handler, 'GET', `/approvals/${id}`, { as: adminA })).status).toBe(200)
    expect((await call(handler, 'GET', `/approvals/${id}`, { as: carol })).status).toBe(404)
    expect((await call(handler, 'GET', '/approvals', { as: alice })).body.approvals).toHaveLength(1)
    expect((await call(handler, 'GET', '/approvals', { as: carol })).body.approvals).toEqual([])
    const filtered = await call(handler, 'GET', '/approvals?state=approved', { as: adminA })
    expect(filtered.body.approvals).toEqual([])
    expect((await call(handler, 'GET', '/approvals?state=x', { as: adminA })).status).toBe(400)
  })

  it('hides an approval from another tenant', async () => {
    const { handler, id } = await pending({ canApprove: () => true })
    expect((await call(handler, 'GET', `/approvals/${id}`, { as: bob })).status).toBe(404)
    expect((await call(handler, 'GET', '/approvals', { as: bob })).body.approvals).toEqual([])
    expect((await call(handler, 'POST', `/approvals/${id}/approve`, { as: bob })).status).toBe(404)
    expect(
      (await call(handler, 'POST', `/approvals/${id}/reject`, { as: bob, body: {} })).status,
    ).toBe(404)
  })

  it('lets an approver approve one time, and the write runs one time', async () => {
    const { handler, id, calls } = await pending({ canApprove: isAdmin })
    const denied = await call(handler, 'POST', `/approvals/${id}/approve`, { as: alice })
    expect(denied.status).toBe(403)
    expect(calls).toHaveLength(0)

    const out = await call(handler, 'POST', `/approvals/${id}/approve`, { as: adminA })
    expect(out.status).toBe(200)
    expect(out.body.approval).toMatchObject({
      state: 'approved',
      decidedBy: 'admin',
      result: { ok: true, ts: '1.2' },
    })
    expect(calls.filter(item => item.url.pathname === '/v1/messages')).toHaveLength(1)

    const again = await call(handler, 'POST', `/approvals/${id}/approve`, { as: adminA })
    expect(again.status).toBe(403)
    expect(again.body.code).toBe('REFUSED')
    expect(calls.filter(item => item.url.pathname === '/v1/messages')).toHaveLength(1)
  })

  it('lets an approver reject with a reason', async () => {
    const { handler, id, calls } = await pending({ canApprove: isAdmin })
    const bad = await call(handler, 'POST', `/approvals/${id}/reject`, {
      as: adminA,
      body: { reason: 5 },
    })
    expect(bad.status).toBe(400)
    const out = await call(handler, 'POST', `/approvals/${id}/reject`, {
      as: adminA,
      body: { reason: 'Not now.' },
    })
    expect(out.body.approval).toMatchObject({ state: 'rejected', error: 'Not now.' })
    const noBody = await pending({ canApprove: isAdmin })
    const plain = await call(noBody.handler, 'POST', `/approvals/${noBody.id}/reject`, {
      as: adminA,
    })
    expect(plain.body.approval.state).toBe('rejected')
    expect(calls).toHaveLength(0)
  })
})

describe('connections', () => {
  it('lists and gets the connections of the tenant, with the sync status', async () => {
    const { handler, connect, store } = rig()
    const a = await connect(alice)
    await connect(bob)
    await store.setSyncState({
      connectionId: a.id,
      resource: 'issues',
      phase: 'backfill',
      cursor: 'internal-cursor',
      records: 12,
      lastRunAt: '2026-12-11T00:00:00.000Z',
    })
    const list = await call(handler, 'GET', '/connections', { as: alice })
    expect(list.body.connections.map((item: { id: string }) => item.id)).toEqual([a.id])
    expect((await call(handler, 'GET', '/connections?connector=chat', { as: alice })).body).toEqual(
      { connections: [] },
    )
    const one = await call(handler, 'GET', `/connections/${a.id}`, { as: alice })
    expect(one.body.connection).toMatchObject({ id: a.id, account: 'octo', status: 'live' })
    expect(one.body.sync).toEqual([
      {
        connectionId: a.id,
        resource: 'issues',
        phase: 'backfill',
        records: 12,
        lastRunAt: '2026-12-11T00:00:00.000Z',
      },
    ])
    expect(one.text).not.toContain('internal-cursor')
    expect((await call(handler, 'GET', `/connections/${a.id}`, { as: bob })).status).toBe(404)
  })

  it('connects with a pasted token, and never returns the token', async () => {
    const { handlerWith, biscuit } = rig()
    const handler = handlerWith({ canManageConnections: isAdmin })
    const out = await call(handler, 'POST', '/connections/acme/token', {
      as: adminA,
      body: { token: PASTED_TOKEN, extra: { signingKey: EXTRA_SECRET } },
    })
    expect(out.status).toBe(201)
    expect(out.body.connection).toMatchObject({
      connector: 'acme',
      kind: 'install',
      account: 'team-1',
      tenant: 'org-a',
    })
    const stored = await biscuit.connections.credentials(out.body.connection)
    expect(stored).toMatchObject({ accessToken: PASTED_TOKEN, extra: { signingKey: EXTRA_SECRET } })
  })

  it('refuses settings when the host app has no hook for them, or the hook says no', async () => {
    const { handlerWith, calls } = rig()
    const body = { token: PASTED_TOKEN, settings: { baseUrl: 'https://internal.test' } }
    const none = handlerWith({ canManageConnections: isAdmin })
    const refused = await call(none, 'POST', '/connections/acme/token', { as: adminA, body })
    expect(refused.status).toBe(403)
    const picky = handlerWith({
      canManageConnections: isAdmin,
      canSetConnectionSettings: (_caller, _connector, settings) =>
        settings.baseUrl === 'https://eu.acme.test',
    })
    const no = await call(picky, 'POST', '/connections/acme/token', { as: adminA, body })
    expect(no.status).toBe(403)
    const start = await call(picky, 'POST', '/connections/acme/start', {
      as: adminA,
      body: { settings: body.settings },
    })
    expect(start.status).toBe(403)
    expect(calls.filter(made => made.url.href.includes('internal.test'))).toEqual([])
  })

  it('passes the settings of one connection to the connector', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({
      canManageConnections: isAdmin,
      canSetConnectionSettings: () => true,
    })
    const out = await call(handler, 'POST', '/connections/acme/token', {
      as: adminA,
      body: { token: PASTED_TOKEN, settings: { baseUrl: 'https://eu.acme.test' } },
    })
    expect(out.status).toBe(201)
    expect(out.body.connection.meta).toMatchObject({ baseUrl: 'https://eu.acme.test' })
    for (const settings of ['text', ['a'], 7]) {
      const bad = await call(handler, 'POST', '/connections/acme/token', {
        as: adminA,
        body: { token: PASTED_TOKEN, settings },
      })
      expect(bad.status).toBe(400)
      expect(bad.body.code).toBe('INVALID_INPUT')
    }
    const long = await call(handler, 'POST', '/connections/acme/token', {
      as: adminA,
      body: { token: PASTED_TOKEN, settings: { big: 'x'.repeat(2100) } },
    })
    expect(long.status).toBe(400)
  })

  it('refuses a token that the service does not accept, with no echo', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({ canManageConnections: isAdmin })
    const out = await call(handler, 'POST', '/connections/acme/token', {
      as: adminA,
      body: { token: 'wrong-token-value' },
    })
    expect(out.status).toBe(502)
    expect(out.text).not.toContain('wrong-token-value')
    const invalid = await call(handler, 'POST', '/connections/acme/token', { as: adminA, body: {} })
    expect(invalid.status).toBe(400)
    const noFlow = await call(handler, 'POST', '/connections/chat/token', {
      as: adminA,
      body: { token: 'x', kind: 'user' },
    })
    expect(noFlow.status).toBe(400)
    const unknown = await call(handler, 'POST', '/connections/nope/token', {
      as: adminA,
      body: { token: 'x' },
    })
    expect(unknown.status).toBe(404)
  })

  it('redacts a pasted token that an error repeats', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({
      canManageConnections: () => {
        throw new BiscuitError('REFUSED', `The token ${PASTED_TOKEN} is on a deny list.`)
      },
    })
    const out = await call(handler, 'POST', '/connections/acme/token', {
      as: adminA,
      body: { token: PASTED_TOKEN },
    })
    expect(out.status).toBe(403)
    expect(out.body.detail).toBe('The token [redacted] is on a deny list.')
  })

  it('fails closed with no canManageConnections hook', async () => {
    const { handler, connect } = rig()
    // An install is not the grant of one person: refused.
    const token = await call(handler, 'POST', '/connections/acme/token', {
      as: adminA,
      body: { token: PASTED_TOKEN },
    })
    expect(token.status).toBe(403)
    expect(token.body.code).toBe('FORBIDDEN')
    const install = await call(handler, 'POST', '/connections/acme/start', {
      as: adminA,
      body: { kind: 'install' },
    })
    expect(install.status).toBe(403)

    const mine = await connect(alice)
    const team = await connect(adminA, 'install')
    const carol = { tenant: 'org-a', userId: 'carol' }
    expect((await call(handler, 'DELETE', `/connections/${mine.id}`, { as: carol })).status).toBe(
      403,
    )
    expect((await call(handler, 'DELETE', `/connections/${team.id}`, { as: alice })).status).toBe(
      403,
    )
    expect((await call(handler, 'DELETE', `/connections/${mine.id}`, { as: bob })).status).toBe(404)
    const removed = await call(handler, 'DELETE', `/connections/${mine.id}`, { as: alice })
    expect(removed.status).toBe(204)
    expect(removed.text).toBe('')
    expect((await call(handler, 'GET', `/connections/${mine.id}`, { as: alice })).status).toBe(404)
  })

  it('gives the hook the connector, the kind and the connection', async () => {
    const seen: unknown[] = []
    const made = rig({
      canManageConnections: (caller, connector, kind, context) => {
        seen.push([caller.userId, connector, kind, context.operation, context.connection?.id])
        return isAdmin(caller)
      },
    })
    const team = await made.connect(adminA, 'install')
    expect(
      (await call(made.handler, 'DELETE', `/connections/${team.id}`, { as: alice })).status,
    ).toBe(403)
    expect(
      (await call(made.handler, 'DELETE', `/connections/${team.id}`, { as: adminA })).status,
    ).toBe(204)
    expect(seen).toEqual([
      ['alice', 'acme', 'install', 'remove', team.id],
      ['admin', 'acme', 'install', 'remove', team.id],
    ])
  })
})
