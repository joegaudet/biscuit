import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { Connector, OAuth2Spec } from '../src/index.js'
import { acme, chat, json, type FakeHandler } from './fake.js'
import {
  alice,
  bob,
  connect,
  defaultHandler,
  errorOf,
  mallory,
  setup,
  STATE_SECRET,
} from './setup.js'

const REDIRECT = 'https://app.test/biscuit/callback'

const tokenHandler: FakeHandler = call => {
  if (call.url.href === 'https://acme.test/oauth/token') {
    const body = call.body as Record<string, string>
    if (body.grant_type === 'authorization_code') {
      if (body.code !== 'code-1') return json({ error: 'invalid_grant' }, { status: 400 })
      return json({
        access_token: 'access-token-AAA111',
        refresh_token: 'refresh-token-RRR111',
        expires_in: 3600,
        token_type: 'bearer',
        scope: 'read write',
        account: 'octo',
      })
    }
    if (body.grant_type === 'refresh_token') {
      if (body.refresh_token !== 'refresh-token-RRR111') {
        return json(
          { error: 'invalid_grant', error_description: 'bad refresh-token' },
          { status: 400 },
        )
      }
      return json({ access_token: 'access-token-BBB222', expires_in: 3600 })
    }
  }
  return defaultHandler(call)
}

describe('connections.start', () => {
  it('builds the authorize URL with PKCE and a signed state', async () => {
    const { biscuit } = setup()
    const { url, state } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    const parsed = new URL(url)
    expect(`${parsed.origin}${parsed.pathname}`).toBe('https://acme.test/oauth/authorize')
    expect(Object.fromEntries(parsed.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client-id-1',
      redirect_uri: REDIRECT,
      scope: 'read write',
      prompt: 'consent',
      code_challenge_method: 'S256',
      state,
    })
    expect(parsed.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
    expect(url).not.toContain('client-secret-XYZ')
  })

  it('keeps the PKCE verifier out of plain view in the state', async () => {
    const { biscuit, calls } = setup({ handler: tokenHandler })
    const { url, state } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    await biscuit.connections.complete('acme', { code: 'code-1', state }, { redirectUri: REDIRECT })
    const verifier = (calls[0]!.body as Record<string, string>).code_verifier!
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(
      new URL(url).searchParams.get('code_challenge'),
    )
    const plain = Buffer.from(state.split('.')[0]!, 'base64url').toString('utf8')
    expect(plain).toContain('"t":"t1"')
    expect(plain).not.toContain(verifier)
    expect(state).not.toContain(verifier)
  })

  it('needs a state secret, a tenant, a known connector and a user for a user grant', async () => {
    const start = { caller: alice, redirectUri: REDIRECT }
    expect(
      (await errorOf(setup({ stateSecret: undefined }).biscuit.connections.start('acme', start)))
        .code,
    ).toBe('CONFIG')
    expect(
      (await errorOf(setup({ stateSecret: 'short' }).biscuit.connections.start('acme', start)))
        .code,
    ).toBe('CONFIG')
    const { biscuit } = setup()
    expect((await errorOf(biscuit.connections.start('nope', start))).code).toBe('NOT_FOUND')
    expect(
      (await errorOf(biscuit.connections.start('acme', { ...start, caller: { tenant: '' } }))).code,
    ).toBe('REFUSED')
    expect(
      (await errorOf(biscuit.connections.start('acme', { ...start, caller: { tenant: 't1' } })))
        .code,
    ).toBe('INVALID_INPUT')
    expect((await errorOf(biscuit.connections.start('chat', start))).code).toBe('INVALID_INPUT')
    expect(
      (await errorOf(biscuit.connections.start('acme', { ...start, authIndex: 1 }))).code,
    ).toBe('INVALID_INPUT')
  })

  it('throws CONFIG when a secret of the connector is missing', async () => {
    const { biscuit } = setup({ secrets: async () => undefined })
    const error = await errorOf(
      biscuit.connections.start('acme', { caller: alice, redirectUri: REDIRECT }),
    )
    expect(error.code).toBe('CONFIG')
    expect(error.message).toContain('clientId')
  })
})

describe('connections.complete', () => {
  async function started(options: Parameters<typeof setup>[0] = {}) {
    const harness = setup({ handler: tokenHandler, ...options })
    const start = await harness.biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    return { ...harness, ...start }
  }

  it('trades the code for a token and stores the connection of the tenant and the user in the state', async () => {
    const { biscuit, store, calls, state } = await started()
    const connection = await biscuit.connections.complete(
      'acme',
      { code: 'code-1', state },
      { redirectUri: REDIRECT },
    )
    expect(connection).toMatchObject({
      tenant: 't1',
      userId: 'alice',
      connector: 'acme',
      kind: 'user',
      account: 'octo',
      accountLabel: 'Octo',
      status: 'backfill',
      scopes: ['read', 'write'],
    })
    expect(JSON.stringify(connection)).not.toContain('access-token')
    expect(calls[0]!.body).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: REDIRECT,
      client_id: 'client-id-1',
      client_secret: 'client-secret-XYZ',
    })
    expect(await store.getCredentials(connection.id)).toEqual({
      accessToken: 'access-token-AAA111',
      refreshToken: 'refresh-token-RRR111',
      tokenType: 'bearer',
      expiresAt: '2026-12-11T01:00:00.000Z',
    })
    expect(await biscuit.connections.get(alice, connection.id)).toEqual(connection)
    expect(await biscuit.connections.list(bob, { userId: 'alice' })).toEqual([connection])
  })

  it('refuses a forged, changed, foreign or expired state', async () => {
    const { biscuit, store, calls, state, clock } = await started()
    const complete = (value: string | undefined, connector = 'acme') =>
      errorOf(
        biscuit.connections.complete(
          connector,
          { code: 'code-1', ...(value === undefined ? {} : { state: value }) },
          { redirectUri: REDIRECT },
        ),
      )
    const [body, signature] = state.split('.') as [string, string]
    const forged = Buffer.from(
      Buffer.from(body, 'base64url').toString('utf8').replace('"t":"t1"', '"t":"t2"'),
    ).toString('base64url')
    for (const bad of [
      undefined,
      '',
      'x.y',
      `${forged}.${signature}`,
      `${body}.${signature}x`,
      body,
    ]) {
      expect((await complete(bad)).code).toBe('INVALID_INPUT')
    }
    const other = setup({ stateSecret: 'another-secret-0123456789', handler: tokenHandler })
    const foreign = await other.biscuit.connections.start('acme', {
      caller: mallory,
      redirectUri: REDIRECT,
    })
    expect((await complete(foreign.state)).code).toBe('INVALID_INPUT')
    expect((await complete(state, 'chat')).code).toBe('INVALID_INPUT')
    clock.time += 11 * 60_000
    expect((await complete(state)).message).toMatch(/invalid or expired/)
    expect(calls).toHaveLength(0)
    expect(await store.listConnections('t1')).toEqual([])
  })

  it('accepts a state one time only', async () => {
    const { biscuit, state, store } = await started()
    await biscuit.connections.complete('acme', { code: 'code-1', state }, { redirectUri: REDIRECT })
    const error = await errorOf(
      biscuit.connections.complete('acme', { code: 'code-1', state }, { redirectUri: REDIRECT }),
    )
    expect(error.code).toBe('INVALID_INPUT')
    expect(error.message).toContain('used already')
    expect(await store.listConnections('t1')).toHaveLength(1)
  })

  it('reports a refusal of the person and a failed exchange, with no secret', async () => {
    const first = await started()
    const denied = await errorOf(
      first.biscuit.connections.complete(
        'acme',
        { error: 'access_denied', state: first.state },
        { redirectUri: REDIRECT },
      ),
    )
    expect(denied.code).toBe('REFUSED')
    expect(denied.message).toContain('access_denied')
    const second = await started()
    const failed = await errorOf(
      second.biscuit.connections.complete(
        'acme',
        { code: 'wrong', state: second.state },
        { redirectUri: REDIRECT },
      ),
    )
    expect(failed.code).toBe('UPSTREAM')
    expect(failed.status).toBe(400)
    expect(failed.message).toContain('invalid_grant')
    expect(failed.message).not.toContain('client-secret-XYZ')
    expect(await second.store.listConnections('t1')).toEqual([])
  })

  it('updates the same connection on a reconnect', async () => {
    const { biscuit, store, state } = await started()
    const first = await biscuit.connections.complete(
      'acme',
      { code: 'code-1', state },
      { redirectUri: REDIRECT },
    )
    await store.updateConnection('t1', first.id, { status: 'needs-reauth' })
    const again = await biscuit.connections.start('acme', { caller: alice, redirectUri: REDIRECT })
    const second = await biscuit.connections.complete(
      'acme',
      { code: 'code-1', state: again.state },
      { redirectUri: REDIRECT },
    )
    expect(second.id).toBe(first.id)
    expect(second.status).toBe('live')
    expect(await store.listConnections('t1')).toHaveLength(1)
  })

  it('sends the client secret in a Basic header and reads custom credentials', async () => {
    const base = acme()
    const spec: OAuth2Spec = {
      ...(base.auth[0] as OAuth2Spec),
      clientAuth: 'basic',
      pkce: false,
      credentials: token => ({
        accessToken: String((token.authed_user as { token: string }).token),
      }),
      identify: async () => ({ account: 'octo', scopes: ['custom'] }),
    }
    const connector: Connector = { ...base, auth: [spec] }
    const { biscuit, store, calls } = setup({
      connectors: [connector, chat()],
      handler: () => json({ authed_user: { token: 'nested-token-CCC333' } }),
    })
    const { state, url } = await biscuit.connections.start('acme', {
      caller: alice,
      redirectUri: REDIRECT,
    })
    expect(new URL(url).searchParams.has('code_challenge')).toBe(false)
    const connection = await biscuit.connections.complete(
      'acme',
      { code: 'c', state },
      { redirectUri: REDIRECT },
    )
    expect(calls[0]!.headers.get('authorization')).toBe(
      `Basic ${Buffer.from('client-id-1:client-secret-XYZ').toString('base64')}`,
    )
    expect(calls[0]!.body).not.toHaveProperty('client_secret')
    expect(calls[0]!.body).not.toHaveProperty('code_verifier')
    expect(connection.scopes).toEqual(['custom'])
    expect(await store.getCredentials(connection.id)).toEqual({
      accessToken: 'nested-token-CCC333',
    })
  })

  it('supports a custom auth through startUrl and complete', async () => {
    const { biscuit, store } = setup()
    const { url, state } = await biscuit.connections.start('acme', {
      caller: { tenant: 't1' },
      redirectUri: REDIRECT,
      authIndex: 2,
    })
    expect(url).toBe(`https://acme.test/apps/biscuit/install?state=${state}`)
    const connection = await biscuit.connections.complete(
      'acme',
      { installation_id: '42', state },
      { redirectUri: REDIRECT },
    )
    expect(connection).toMatchObject({ kind: 'install', account: 'team-42', tenant: 't1' })
    expect(connection.userId).toBeUndefined()
    expect(await store.getCredentials(connection.id)).toEqual({ accessToken: 'inst-token-42' })
  })
})

describe('connections.createWithToken, remove', () => {
  it('checks the token with the connector and stores the connection', async () => {
    const { biscuit, store } = setup()
    const connection = await biscuit.connections.createWithToken('acme', {
      caller: alice,
      credentials: { accessToken: 'bot-token-1' },
    })
    expect(connection).toMatchObject({
      kind: 'install',
      account: 'team-1',
      tenant: 't1',
      meta: { teamId: 'team-1', authIndex: 1 },
    })
    expect(connection.userId).toBeUndefined()
    expect(await store.getCredentials(connection.id)).toEqual({ accessToken: 'bot-token-1' })
  })

  it('stores nothing for a token that the service refuses, or a kind with no token auth', async () => {
    const { biscuit, store } = setup()
    const create = (extra: object) =>
      errorOf(
        biscuit.connections.createWithToken('acme', {
          caller: alice,
          credentials: { accessToken: 'bad-token-000' },
          ...extra,
        }),
      )
    expect((await create({})).code).toBe('UPSTREAM')
    expect((await create({ kind: 'user' })).code).toBe('INVALID_INPUT')
    expect((await create({ caller: { tenant: '' } })).code).toBe('REFUSED')
    expect(await store.listConnections('t1')).toEqual([])
  })

  it('removes a connection of the tenant of the caller only', async () => {
    const { biscuit, store } = setup()
    const connection = await connect(store)
    expect((await errorOf(biscuit.connections.remove(mallory, connection.id))).code).toBe(
      'NOT_FOUND',
    )
    expect((await errorOf(biscuit.connections.get(mallory, connection.id))).code).toBe('NOT_FOUND')
    expect(await biscuit.connections.list(mallory)).toEqual([])
    await biscuit.connections.remove(alice, connection.id)
    expect(await store.getConnection('t1', connection.id)).toBeUndefined()
    expect(await store.getCredentials(connection.id)).toBeUndefined()
  })
})

describe('connections.credentials', () => {
  const expired = {
    accessToken: 'access-token-AAA111',
    refreshToken: 'refresh-token-RRR111',
    expiresAt: '2026-12-10T23:59:00.000Z',
    extra: { verification: 'verify-token-1' },
  }

  it('returns a token that is still valid, with no call', async () => {
    const { biscuit, store, calls } = setup({ handler: tokenHandler })
    const connection = await connect(
      store,
      { kind: 'user', userId: 'alice' },
      { ...expired, expiresAt: '2026-12-11T01:00:00.000Z' },
    )
    expect((await biscuit.connections.credentials(connection)).accessToken).toBe(
      'access-token-AAA111',
    )
    expect(calls).toHaveLength(0)
  })

  it('refreshes an expired token with the refresh grant and stores the new one', async () => {
    const { biscuit, store, calls } = setup({ handler: tokenHandler })
    const connection = await connect(store, { kind: 'user', userId: 'alice' }, expired)
    const fresh = await biscuit.connections.credentials(connection)
    expect(fresh).toEqual({
      accessToken: 'access-token-BBB222',
      refreshToken: 'refresh-token-RRR111',
      expiresAt: '2026-12-11T01:00:00.000Z',
      extra: { verification: 'verify-token-1' },
    })
    expect(calls[0]!.body).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-token-RRR111',
      client_id: 'client-id-1',
      client_secret: 'client-secret-XYZ',
    })
    expect(await store.getCredentials(connection.id)).toEqual(fresh)
  })

  it('refreshes one time for calls at the same time', async () => {
    const { biscuit, store, calls } = setup({ handler: tokenHandler })
    const connection = await connect(store, { kind: 'user', userId: 'alice' }, expired)
    const all = await Promise.all([1, 2, 3].map(() => biscuit.connections.credentials(connection)))
    expect(new Set(all.map(c => c.accessToken))).toEqual(new Set(['access-token-BBB222']))
    expect(calls).toHaveLength(1)
  })

  it('marks the connection needs-reauth when the refresh is refused', async () => {
    const { biscuit, store } = setup({ handler: tokenHandler })
    const connection = await connect(
      store,
      { kind: 'user', userId: 'alice' },
      { ...expired, refreshToken: 'refresh-token-revoked' },
    )
    const error = await errorOf(biscuit.connections.credentials(connection))
    expect(error.code).toBe('NEEDS_REAUTH')
    expect(error.message).toContain('invalid_grant')
    expect(JSON.stringify([error.message, error.details])).not.toContain('refresh-token')
    expect((await store.getConnection('t1', connection.id))?.status).toBe('needs-reauth')
    expect((await errorOf(biscuit.run('acme.issues.get', { id: '1' }, alice))).code).toBe(
      'NEEDS_REAUTH',
    )
  })

  it('does not mark the connection when the token URL is down', async () => {
    const { biscuit, store } = setup({ handler: () => json({}, { status: 503 }) })
    const connection = await connect(store, { kind: 'user', userId: 'alice' }, expired)
    const error = await errorOf(biscuit.connections.credentials(connection))
    expect(error.code).toBe('UPSTREAM')
    expect((await store.getConnection('t1', connection.id))?.status).toBe('live')
  })

  it('marks the connection when an expired token has no way to refresh', async () => {
    const { biscuit, store } = setup()
    const connection = await connect(
      store,
      { kind: 'user', userId: 'alice' },
      { accessToken: 'access-token-AAA111', expiresAt: expired.expiresAt },
    )
    expect((await errorOf(biscuit.connections.credentials(connection))).code).toBe('NEEDS_REAUTH')
    expect((await store.getConnection('t1', connection.id))?.status).toBe('needs-reauth')
  })

  it('uses the refresh of the spec, for OAuth and for a custom auth', async () => {
    const base = acme()
    const spec: OAuth2Spec = {
      ...(base.auth[0] as OAuth2Spec),
      refresh: async (_context, credentials) => ({
        ...credentials,
        accessToken: 'spec-refreshed-DDD444',
        expiresAt: '2027-01-01T00:00:00.000Z',
      }),
    }
    const { biscuit, store, calls } = setup({
      connectors: [{ ...base, auth: [spec, ...base.auth.slice(1)] }, chat()],
    })
    const user = await connect(store, { kind: 'user', userId: 'alice' }, expired)
    expect((await biscuit.connections.credentials(user)).accessToken).toBe('spec-refreshed-DDD444')
    const install = await connect(
      store,
      { account: 'team-42' },
      { accessToken: 'inst-token-42', expiresAt: expired.expiresAt },
    )
    expect(await biscuit.connections.credentials(install)).toEqual({
      accessToken: 'inst-token-fresh-team-42',
      expiresAt: '2030-01-01T00:00:00.000Z',
    })
    expect(calls).toHaveLength(0)
  })

  it('refreshes before a run, and after a 401 in a run', async () => {
    let fresh = false
    const { biscuit, store, calls } = setup({
      handler: call => {
        if (call.url.host === 'acme.test') {
          fresh = true
          return json({ access_token: 'access-token-BBB222', expires_in: 3600 })
        }
        return call.headers.get('authorization') === 'Bearer access-token-BBB222'
          ? json({ id: '1' })
          : json({ message: 'expired' }, { status: 401 })
      },
    })
    // The token looks valid, but the service says 401.
    const connection = await connect(
      store,
      { kind: 'user', userId: 'alice' },
      { ...expired, expiresAt: '2026-12-12T00:00:00.000Z' },
    )
    const result = await biscuit.run('acme.issues.get', { id: '1' }, alice)
    expect(result).toEqual({ status: 'done', output: { id: '1' } })
    expect(fresh).toBe(true)
    expect(calls.map(call => call.url.host)).toEqual([
      'api.acme.test',
      'acme.test',
      'api.acme.test',
    ])
    expect((await store.getCredentials(connection.id))?.accessToken).toBe('access-token-BBB222')
  })

  it('marks the connection when a token with no refresh gets a 401', async () => {
    const { biscuit, store, calls } = setup({
      handler: call =>
        call.url.pathname === '/v1/whoami'
          ? json({ team: 'team-1' })
          : json({ message: 'revoked' }, { status: 401 }),
    })
    const connection = await biscuit.connections.createWithToken('acme', {
      caller: alice,
      credentials: { accessToken: 'bot-token-1' },
    })
    const error = await errorOf(biscuit.http(connection).request({ url: '/issues/1' }))
    expect(error.code).toBe('NEEDS_REAUTH')
    expect((await store.getConnection('t1', connection.id))?.status).toBe('needs-reauth')
    // The custom auth of the same kind did not refresh a token that it did not make.
    expect(calls.filter(call => call.url.pathname === '/v1/issues/1')).toHaveLength(1)
    expect((await store.getCredentials(connection.id))?.accessToken).toBe('bot-token-1')
  })

  it('uses the state secret constant', () => {
    expect(STATE_SECRET.length).toBeGreaterThan(16)
  })
})
