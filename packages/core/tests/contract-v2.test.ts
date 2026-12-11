// Tests for the additions of contract v2: classify, visibility, schemaIssues, the http options,
// the OAuth details, `removed` in a change event, leases and the connection list of the store.
import { describe, expect, it } from 'vitest'
import {
  BiscuitError,
  createHttpClient,
  defineAction,
  memoryStore,
  schemaIssues,
  type ChangeListener,
  type Connection,
  type Connector,
  type MirrorRecord,
  type OAuth2Spec,
  type RateLimit,
} from '../src/index.js'
import { acme, chat, fakeFetch, issueRecord, json, type FakeHandler } from './fake.js'
import { alice, connect, errorOf, setup } from './setup.js'

const connection: Connection = {
  id: 'c1',
  tenant: 't1',
  connector: 'acme',
  kind: 'install',
  account: 'team-1',
  status: 'live',
  scopes: [],
  meta: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const NOW = '2026-12-11T00:00:00.000Z'

function client(
  handler: FakeHandler,
  classify: NonNullable<Connector['classify']>,
  extra: Partial<Parameters<typeof createHttpClient>[0]> = {},
) {
  const { fetch, calls } = fakeFetch(handler)
  const sleeps: number[] = []
  const asked: (boolean | undefined)[] = []
  const limits: RateLimit[] = []
  const http = createHttpClient({
    connector: { ...acme(), classify },
    connection,
    credentials: async options => {
      asked.push(options?.refresh)
      return { accessToken: options?.refresh ? 'token-fresh-xyz789' : 'token-secret-abc123' }
    },
    fetch,
    sleep: async ms => {
      sleeps.push(ms)
    },
    onRateLimit: limit => limits.push(limit),
    now: () => new Date(NOW),
    ...extra,
  })
  return { http, calls, sleeps, asked, limits }
}

describe('Connector.classify', () => {
  it('sees each response with the parsed body, and undefined keeps the default rules', async () => {
    const seen: unknown[] = []
    const { http } = client(
      call =>
        call.url.pathname.endsWith('/missing')
          ? json({ message: 'gone' }, { status: 404 })
          : json({ ok: true }),
      response => {
        seen.push([response.status, response.data, response.headers.get('content-type')])
        return undefined
      },
    )
    expect((await http.request({ url: '/issues/1' })).data).toEqual({ ok: true })
    expect((await errorOf(http.request({ url: '/missing' }))).code).toBe('UPSTREAM')
    expect(seen).toEqual([
      [200, { ok: true }, 'application/json'],
      [404, { message: 'gone' }, 'application/json'],
    ])
  })

  it('treats a 403 as a rate limit: waits for retryAfterSeconds and tries again', async () => {
    let tries = 0
    const { http, sleeps, limits, calls } = client(
      () => {
        tries += 1
        return tries === 1 ? json({ message: 'slow down' }, { status: 403 }) : json({ id: 1 })
      },
      response =>
        response.status === 403 ? { kind: 'rate-limited', retryAfterSeconds: 2 } : undefined,
    )
    // POST: a rate limit is retried for each method, like a 429.
    const response = await http.request({ method: 'POST', url: '/issues', json: {} })
    expect(response.data).toEqual({ id: 1 })
    expect(sleeps).toEqual([2000])
    expect(calls).toHaveLength(2)
    expect(limits[0]).toEqual({ remaining: 0, resetAt: '2026-12-11T00:00:02.000Z' })
  })

  it('throws RATE_LIMITED when the retries are used up or the wait is too long', async () => {
    const limited = client(
      () => json({ errors: [{ extensions: { code: 'RATELIMITED' } }] }, { status: 400 }),
      response => (response.status === 400 ? { kind: 'rate-limited' } : undefined),
      { maxRetries: 2 },
    )
    const error = await errorOf(limited.http.request({ url: '/x' }))
    expect(error).toBeInstanceOf(BiscuitError)
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(400)
    expect(limited.calls).toHaveLength(3)
    expect(limited.sleeps).toEqual([500, 1000])

    const long = client(
      () => json({}, { status: 403 }),
      () => ({ kind: 'rate-limited', resetAt: '2026-12-11T01:00:00.000Z' }),
    )
    const late = await errorOf(long.http.request({ url: '/x' }))
    expect(late.code).toBe('RATE_LIMITED')
    expect(long.calls).toHaveLength(1)
    expect((late.details as { rateLimit: RateLimit }).rateLimit.resetAt).toBe(
      '2026-12-11T01:00:00.000Z',
    )
  })

  it('treats a 200 with an error body as rate-limited, needs-reauth or an error', async () => {
    const classify: NonNullable<Connector['classify']> = ({ data }) => {
      const error = (data as { error?: string } | undefined)?.error
      if (error === 'ratelimited') return { kind: 'rate-limited', retryAfterSeconds: 1 }
      if (error === 'token_expired') return { kind: 'needs-reauth' }
      if (error !== undefined) return { kind: 'error', message: `the service said ${error}` }
      return undefined
    }
    let tries = 0
    const slow = client(() => {
      tries += 1
      return tries === 1 ? json({ ok: false, error: 'ratelimited' }) : json({ ok: true })
    }, classify)
    expect((await slow.http.request({ url: '/x' })).data).toEqual({ ok: true })
    expect(slow.sleeps).toEqual([1000])

    // needs-reauth: one refresh, one more try with the new token.
    const stale = client(
      call =>
        call.headers.get('authorization') === 'Bearer token-fresh-xyz789'
          ? json({ ok: true })
          : json({ ok: false, error: 'token_expired' }),
      classify,
    )
    expect((await stale.http.request({ url: '/x' })).data).toEqual({ ok: true })
    expect(stale.asked).toEqual([undefined, true])

    const revoked = client(() => json({ ok: false, error: 'token_expired' }), classify)
    const gone = await errorOf(revoked.http.request({ url: '/x' }))
    expect(gone.code).toBe('NEEDS_REAUTH')
    expect(revoked.calls).toHaveLength(2)

    const bad = client(() => json({ ok: false, error: 'channel_not_found' }), classify)
    const failed = await errorOf(bad.http.request({ url: '/x' }))
    expect(failed.code).toBe('UPSTREAM')
    expect(failed.message).toContain('the service said channel_not_found')
    expect(bad.calls).toHaveLength(1)
  })

  it('removes a secret from the message of a classified error', async () => {
    const { http } = client(
      () => json({ ok: false }),
      () => ({ kind: 'error', message: 'bad token token-secret-abc123' }),
    )
    const error = await errorOf(http.request({ url: '/x' }))
    expect(error.message).not.toContain('token-secret-abc123')
  })

  it('reaches the runtime: a classified reauth marks the connection', async () => {
    const connector: Connector = {
      ...acme(),
      classify: ({ data }) =>
        (data as { error?: string } | undefined)?.error === 'revoked'
          ? { kind: 'needs-reauth' }
          : undefined,
    }
    const { biscuit, store } = setup({
      connectors: [connector, chat()],
      handler: () => json({ error: 'revoked' }),
    })
    const made = await connect(store)
    const error = await errorOf(biscuit.http(made).request({ url: '/issues/1' }))
    expect(error.code).toBe('NEEDS_REAUTH')
    expect((await store.getConnection('t1', made.id))?.status).toBe('needs-reauth')
  })
})

describe('biscuit.run and NEEDS_REAUTH', () => {
  function withThrowingAction() {
    const base = acme()
    const connector: Connector = {
      ...base,
      actions: [
        ...base.actions,
        defineAction({
          name: 'acme.token.check',
          connector: 'acme',
          title: 'Check the token',
          description: 'Throws NEEDS_REAUTH with no HTTP call.',
          risk: 'read',
          input: { type: 'object' },
          async run() {
            throw new BiscuitError('NEEDS_REAUTH', 'The service says the grant is gone.')
          },
        }),
        defineAction({
          name: 'acme.token.write',
          connector: 'acme',
          title: 'Write with the token',
          description: 'Throws NEEDS_REAUTH with no HTTP call.',
          risk: 'write',
          input: { type: 'object' },
          async run() {
            throw new BiscuitError('NEEDS_REAUTH', 'The service says the grant is gone.')
          },
        }),
      ],
    }
    return connector
  }

  it('marks the connection when an action throws NEEDS_REAUTH itself', async () => {
    const { biscuit, store } = setup({ connectors: [withThrowingAction(), chat()] })
    const made = await connect(store)
    const error = await errorOf(biscuit.run('acme.token.check', {}, { tenant: 't1' }))
    expect(error.code).toBe('NEEDS_REAUTH')
    expect((await store.getConnection('t1', made.id))?.status).toBe('needs-reauth')
  })

  it('marks the connection when an approved action throws NEEDS_REAUTH', async () => {
    const { biscuit, store } = setup({
      connectors: [withThrowingAction(), chat()],
      policy: { approveWrite: () => ({ decision: 'ask' }), filterQuery: () => ({}) },
    })
    const made = await connect(store)
    const result = await biscuit.run('acme.token.write', {}, { tenant: 't1' })
    if (result.status !== 'pending') throw new Error('Expected a pending approval.')
    const approval = await biscuit.approvals.approve(result.approval.id, alice)
    expect(approval.state).toBe('failed')
    expect((await store.getConnection('t1', made.id))?.status).toBe('needs-reauth')
  })
})

describe('biscuit.visibility', () => {
  it('returns the answer of the policy, the one that query uses', async () => {
    const asked: unknown[] = []
    const { biscuit } = setup({
      policy: {
        approveWrite: () => ({ decision: 'run' }),
        filterQuery: (query, caller) => {
          asked.push([query, caller])
          return { scopes: { acme: ['repo-1'] } }
        },
      },
    })
    const query = { connectors: ['acme'], type: 'issue' }
    expect(await biscuit.visibility(query, alice)).toEqual({ scopes: { acme: ['repo-1'] } })
    expect(asked).toEqual([[query, alice]])
  })

  it('fails closed like query: REFUSED, NO_POLICY, and {} in development mode', async () => {
    const refusing = setup({
      policy: { approveWrite: () => ({ decision: 'run' }), filterQuery: () => 'refuse' },
    })
    expect((await errorOf(refusing.biscuit.visibility({}, alice))).code).toBe('REFUSED')
    expect((await errorOf(refusing.biscuit.visibility({}, { tenant: '' }))).code).toBe('REFUSED')
    expect((await errorOf(setup().biscuit.visibility({}, alice))).code).toBe('NO_POLICY')
    expect(await setup({ mode: 'development' }).biscuit.visibility({}, alice)).toEqual({})
  })
})

describe('schemaIssues', () => {
  const schema = {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
  }

  it('returns no issue for a valid value and the paths for a bad one', () => {
    expect(schemaIssues(schema, { name: 'a', tags: ['x'] })).toEqual([])
    const issues = schemaIssues(schema, { name: 'a', tags: ['x', 2] })
    expect(issues.map(issue => issue.path)).toEqual(['/tags/1'])
    expect(schemaIssues(schema, {})[0]?.path).toBe('')
  })

  it('throws CONFIG for a schema that cannot be used', () => {
    expect(() => schemaIssues({ $ref: '#/nowhere' }, {})).toThrow(BiscuitError)
  })
})

describe('createBiscuit({ http })', () => {
  it('passes the retry settings to the HTTP clients it makes', async () => {
    const sleeps: number[] = []
    const { biscuit, store, calls } = setup({
      handler: () => json({ message: 'down' }, { status: 503 }),
      http: {
        maxRetries: 1,
        baseDelayMs: 7,
        sleep: async ms => {
          sleeps.push(ms)
        },
      },
    })
    const made = await connect(store)
    const error = await errorOf(biscuit.http(made).request({ url: '/issues/1' }))
    expect(error.code).toBe('UPSTREAM')
    expect(calls).toHaveLength(2)
    expect(sleeps).toEqual([7])
  })
})

describe('OAuth2Spec.scopeSeparator and tokenRequest', () => {
  const REDIRECT = 'https://app.test/callback'
  const token = { access_token: 'access-token-AAA111', account: 'octo' }

  it('joins the scopes with the separator of the spec', async () => {
    const base = acme()
    const spec: OAuth2Spec = { ...(base.auth[0] as OAuth2Spec), scopeSeparator: ',' }
    const { biscuit } = setup({ connectors: [{ ...base, auth: [spec] }, chat()] })
    const { url } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    expect(new URL(url).searchParams.get('scope')).toBe('read,write')
    const plain = await setup().biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    expect(new URL(plain.url).searchParams.get('scope')).toBe('read write')
  })

  it('sends a JSON body to the token URL for the exchange and the refresh', async () => {
    const base = acme()
    const spec: OAuth2Spec = {
      ...(base.auth[0] as OAuth2Spec),
      tokenRequest: 'json',
      clientAuth: 'basic',
      pkce: false,
    }
    const { biscuit, store, calls, clock } = setup({
      connectors: [{ ...base, auth: [spec] }, chat()],
      handler: () => json({ ...token, refresh_token: 'refresh-token-RRR111', expires_in: 60 }),
    })
    const { state } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    const made = await biscuit.connections.complete(
      'acme',
      { code: 'code-1', state },
      { redirectUri: REDIRECT },
    )
    expect(calls[0]!.headers.get('content-type')).toBe('application/json')
    expect(calls[0]!.headers.get('authorization')).toMatch(/^Basic /)
    expect(calls[0]!.body).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: REDIRECT,
    })
    clock.time += 120_000
    await biscuit.connections.credentials((await store.getConnection('t1', made.id))!)
    expect(calls[1]!.headers.get('content-type')).toBe('application/json')
    expect(calls[1]!.body).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-token-RRR111',
    })
  })

  it('puts the client id and secret in the JSON body with body auth', async () => {
    const base = acme()
    const spec: OAuth2Spec = { ...(base.auth[0] as OAuth2Spec), tokenRequest: 'json', pkce: false }
    const { biscuit, calls } = setup({
      connectors: [{ ...base, auth: [spec] }, chat()],
      handler: () => json(token),
    })
    const { state } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    await biscuit.connections.complete('acme', { code: 'c', state }, { redirectUri: REDIRECT })
    expect(calls[0]!.body).toMatchObject({
      client_id: 'client-id-1',
      client_secret: 'client-secret-XYZ',
    })
  })
})

describe('the removed list of a change event', () => {
  const ref = (id: string) => ({ connector: 'acme', type: 'issue', id })
  const noScope = ({ scope: _scope, ...rest }: MirrorRecord): MirrorRecord => rest

  it('carries the scope that each deleted record had, for each kind of delete', async () => {
    const { biscuit, store } = setup()
    const made = await connect(store)
    const events: Parameters<ChangeListener>[0][] = []
    biscuit.onChange(event => {
      events.push(event)
    })
    await biscuit.apply(made, [
      { op: 'upsert', record: issueRecord('1', { scope: 'repo-a' }) },
      { op: 'upsert', record: issueRecord('2', { scope: 'repo-b' }) },
      { op: 'upsert', record: noScope(issueRecord('3')) },
      { op: 'upsert', record: issueRecord('gone', { scope: 'repo-c' }) },
    ])
    expect(events[0]!.removed).toEqual([])
    await biscuit.apply(made, [
      { op: 'delete', ref: ref('1') },
      // A tombstone with no scope: the stored scope still reaches the listener.
      { op: 'upsert', record: noScope(issueRecord('2', { deleted: true })) },
      { op: 'delete', ref: ref('3') },
      // The fake service answers 404 for "gone", so the refetch becomes a delete.
      { op: 'refetch', ref: ref('gone') },
    ])
    expect(events[1]!.deleted).toEqual([ref('1'), ref('2'), ref('3'), ref('gone')])
    expect(events[1]!.removed).toEqual([
      { ref: ref('1'), scope: 'repo-a', connectionId: made.id },
      { ref: ref('2'), scope: 'repo-b', connectionId: made.id },
      { ref: ref('3'), connectionId: made.id },
      { ref: ref('gone'), scope: 'repo-c', connectionId: made.id },
    ])
  })

  it('reads the scope of the copy of this connection, not of another one', async () => {
    const { biscuit, store } = setup()
    const first = await connect(store)
    const second = await connect(store, { account: 'team-2' })
    await biscuit.apply(first, [{ op: 'upsert', record: issueRecord('1', { scope: 'repo-a' }) }])
    await biscuit.apply(second, [{ op: 'upsert', record: issueRecord('1', { scope: 'repo-z' }) }])
    const events: Parameters<ChangeListener>[0][] = []
    biscuit.onChange(event => {
      events.push(event)
    })
    await biscuit.apply(first, [{ op: 'delete', ref: ref('1') }])
    expect(events[0]!.removed).toEqual([{ ref: ref('1'), scope: 'repo-a', connectionId: first.id }])
  })
})

describe('memoryStore leases and listSyncableConnections', () => {
  it('gives a lease to one holder, lets an expired one be taken, and fails a stale renew', async () => {
    const clock = { time: 1000 }
    const store = memoryStore({ now: () => new Date(clock.time) })
    const first = await store.lease!('k', 100)
    expect(first).toBeDefined()
    expect(await store.lease!('k', 100)).toBeUndefined()
    expect(await store.lease!('other', 100)).toBeDefined()
    clock.time += 50
    expect(await first!.renew()).toBe(true)
    clock.time += 99
    expect(await store.lease!('k', 100)).toBeUndefined()
    clock.time += 1
    const second = await store.lease!('k', 100)
    expect(second).toBeDefined()
    expect(second!.token).not.toBe(first!.token)
    expect(await first!.renew()).toBe(false)
    await first!.release()
    expect(await store.lease!('k', 100)).toBeUndefined()
    await second!.release()
    expect(await store.lease!('k', 100)).toBeDefined()
  })

  it('lists the connections of each tenant that are not removed, in pages', async () => {
    const clock = { time: Date.parse(NOW) }
    const store = memoryStore({ now: () => new Date((clock.time += 1000)) })
    const a = await connect(store, { tenant: 't1' })
    const b = await connect(store, { tenant: 't2' })
    const c = await connect(store, { tenant: 't3' })
    await store.updateConnection('t2', b.id, { status: 'removed' })
    const one = await store.listSyncableConnections!({ limit: 1 })
    expect(one.connections.map(item => item.id)).toEqual([a.id])
    expect(one.cursor).toBeDefined()
    const two = await store.listSyncableConnections!({ limit: 1, cursor: one.cursor! })
    expect(two.connections.map(item => item.id)).toEqual([c.id])
    expect(two.cursor).toBeUndefined()
    expect((await store.listSyncableConnections!()).connections).toHaveLength(2)
  })
})

describe('per-connection settings', () => {
  const REDIRECT = 'https://app.test/callback'

  function seeing(seen: unknown[]): Connector {
    const base = acme()
    const oauth: OAuth2Spec = {
      ...(base.auth[0] as OAuth2Spec),
      identify: async (context, token) => {
        seen.push(context.settings)
        return { account: String(token.account) }
      },
    }
    return {
      ...base,
      auth: [
        oauth,
        {
          type: 'token',
          kind: 'install',
          label: 'Token',
          secrets: [],
          identify: async context => {
            seen.push(context.settings)
            return { account: String(context.settings.baseUrl ?? 'default') }
          },
        },
      ],
    }
  }

  it('merges the settings of createWithToken over the connector settings for identify', async () => {
    const seen: unknown[] = []
    const { biscuit } = setup({ connectors: [seeing(seen), chat()] })
    const one = await biscuit.connections.createWithToken('acme', {
      caller: alice,
      credentials: { accessToken: 'bot-token-1' },
      settings: { baseUrl: 'https://one.acme.test' },
    })
    const two = await biscuit.connections.createWithToken('acme', {
      caller: alice,
      credentials: { accessToken: 'bot-token-2' },
    })
    expect(seen).toEqual([{ region: 'eu', baseUrl: 'https://one.acme.test' }, { region: 'eu' }])
    expect([one.account, two.account]).toEqual(['https://one.acme.test', 'default'])
  })

  it('carries the settings of start in the signed state to identify', async () => {
    const seen: unknown[] = []
    const { biscuit } = setup({
      connectors: [seeing(seen), chat()],
      handler: () => json({ access_token: 'access-token-AAA111', account: 'octo' }),
    })
    const { state } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
      settings: { baseUrl: 'https://two.acme.test', region: 'us' },
    })
    await biscuit.connections.complete('acme', { code: 'c', state }, { redirectUri: REDIRECT })
    expect(seen).toEqual([{ region: 'us', baseUrl: 'https://two.acme.test' }])
    // A changed state does not pass: the settings are signed.
    const next = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
      settings: { baseUrl: 'https://two.acme.test' },
    })
    const [body, signature] = next.state.split('.') as [string, string]
    const forged = Buffer.from(
      Buffer.from(body, 'base64url').toString().replace('two.acme.test', 'evil.acme.test'),
    ).toString('base64url')
    const error = await errorOf(
      biscuit.connections.complete(
        'acme',
        { code: 'c', state: `${forged}.${signature}` },
        { redirectUri: REDIRECT },
      ),
    )
    expect(error.code).toBe('INVALID_INPUT')
  })

  it('refuses settings that are not a plain JSON object, or too long', async () => {
    const { biscuit } = setup()
    for (const settings of [['a'], 'text', { big: 'x'.repeat(2001) }]) {
      const error = await errorOf(
        biscuit.connections.createWithToken('acme', {
          caller: alice,
          credentials: { accessToken: 'bot-token-1' },
          settings: settings as never,
        }),
      )
      expect(error.code).toBe('INVALID_INPUT')
      const started = await errorOf(
        biscuit.connections.start('acme', {
          caller: alice,
          redirectUri: REDIRECT,
          settings: settings as never,
        }),
      )
      expect(started.code).toBe('INVALID_INPUT')
    }
  })
})
