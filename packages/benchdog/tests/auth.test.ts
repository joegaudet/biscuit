import { FAKE_ACCESS_TOKEN, harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { accountOf, benchdog, normalizeBaseUrl, rateLimit } from '../src/index.js'
import { ACCOUNT, BASE_URL, DASHBOARD_URL, benchdogRoutes } from './fake-benchdog.js'

const options = {
  connection: false as const,
  serviceOptions: { baseUrl: BASE_URL },
}

describe('token auth', () => {
  it('connects with a pasted token and reads the account from GET /me', async () => {
    const h = await harness(benchdog, {
      ...options,
      settings: { baseUrl: `${BASE_URL}/`, dashboardUrl: DASHBOARD_URL },
      routes: service => void benchdogRoutes(service),
    })
    const connection = await h.biscuit.connections.createWithToken('benchdog', {
      caller: h.caller,
      credentials: { accessToken: FAKE_ACCESS_TOKEN },
    })
    expect(connection.kind).toBe('install')
    expect(connection.account).toBe(ACCOUNT)
    expect(connection.accountLabel).toBe(`Alice at ${ACCOUNT}`)
    expect(connection.scopes).toEqual(['staging:admin', 'production:editor'])
    expect(connection.meta).toMatchObject({
      baseUrl: BASE_URL,
      dashboardUrl: DASHBOARD_URL,
      authHeader: 'authorization',
      authScheme: 'Bearer',
      userId: 'alice',
      roles: { staging: 'admin', production: 'editor' },
    })
    expect(JSON.stringify(connection)).not.toContain(FAKE_ACCESS_TOKEN)
    const [me] = h.service.requestsTo('GET', '/me')
    expect(me?.headers.get('authorization')).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`)
    expect(me?.headers.get('x-benchdog-source')).toBe('external')
    // The new connection then calls the API with the same header.
    expect(
      await h.run('benchdog.environments.list', {}, { connectionId: connection.id }),
    ).toMatchObject({
      environments: [{ name: 'staging' }, { name: 'production' }],
    })
  })

  it('sends the token in a custom header when the settings say so', async () => {
    const h = await harness(benchdog, {
      ...options,
      settings: { baseUrl: BASE_URL, authHeader: 'X-Internal-Token', authScheme: '' },
      routes: service => void benchdogRoutes(service),
    })
    const connection = await h.biscuit.connections.createWithToken('benchdog', {
      caller: h.caller,
      credentials: { accessToken: FAKE_ACCESS_TOKEN },
    })
    const [me] = h.service.requestsTo('GET', '/me')
    expect(me?.headers.get('x-internal-token')).toBe(FAKE_ACCESS_TOKEN)
    expect(me?.headers.get('authorization')).toBeNull()
    expect(connection.meta).toMatchObject({ authHeader: 'X-Internal-Token', authScheme: '' })
  })

  it('fails with a clear error when the host app refuses the token', async () => {
    const h = await harness(benchdog, {
      ...options,
      settings: { baseUrl: BASE_URL },
      routes: service => void service.on('GET', '/me', () => new Response('{}', { status: 401 })),
    })
    const attempt = h.biscuit.connections.createWithToken('benchdog', {
      caller: h.caller,
      credentials: { accessToken: FAKE_ACCESS_TOKEN },
    })
    await expect(attempt).rejects.toMatchObject({ code: 'NEEDS_REAUTH' })
    await attempt.catch((error: unknown) => {
      expect(String((error as Error).message)).toContain('host app must accept')
      expect(String((error as Error).message)).not.toContain(FAKE_ACCESS_TOKEN)
    })
  })

  it('takes the base URL from the settings of the connection', async () => {
    // The connector has no `baseUrl` setting. Each connection names its own Benchdog.
    const h = await harness(benchdog, {
      ...options,
      routes: service => void benchdogRoutes(service),
    })
    const connection = await h.biscuit.connections.createWithToken('benchdog', {
      caller: h.caller,
      credentials: { accessToken: FAKE_ACCESS_TOKEN },
      settings: { baseUrl: `${BASE_URL}/`, dashboardUrl: DASHBOARD_URL },
    })
    expect(connection.account).toBe(ACCOUNT)
    expect(connection.meta).toMatchObject({ baseUrl: BASE_URL, dashboardUrl: DASHBOARD_URL })
    expect(
      await h.run('benchdog.environments.list', {}, { connectionId: connection.id }),
    ).toMatchObject({ environments: [{ name: 'staging' }, { name: 'production' }] })
  })

  it('prefers the settings of the connection to the connector settings', async () => {
    const h = await harness(benchdog, {
      ...options,
      settings: { baseUrl: 'https://other.invalid/benchdog/api' },
      routes: service => void benchdogRoutes(service),
    })
    const connection = await h.biscuit.connections.createWithToken('benchdog', {
      caller: h.caller,
      credentials: { accessToken: FAKE_ACCESS_TOKEN },
      settings: { baseUrl: BASE_URL },
    })
    expect(connection.meta).toMatchObject({ baseUrl: BASE_URL })
  })

  it('needs a base URL', async () => {
    const h = await harness(benchdog, options)
    await expect(
      h.biscuit.connections.createWithToken('benchdog', {
        caller: h.caller,
        credentials: { accessToken: FAKE_ACCESS_TOKEN },
      }),
    ).rejects.toMatchObject({ code: 'CONFIG' })
    expect(h.service.requests).toHaveLength(0)
  })
})

describe('base URL', () => {
  it('normalizes, and refuses a URL with a query or credentials', () => {
    expect(normalizeBaseUrl('https://a.invalid/benchdog/api//')).toBe(
      'https://a.invalid/benchdog/api',
    )
    expect(accountOf('https://a.invalid:8443/benchdog/api')).toBe('a.invalid:8443/benchdog/api')
    expect(() => normalizeBaseUrl('https://user:pw@a.invalid/x')).toThrow(/user, password/)
    expect(() => normalizeBaseUrl('ftp://a.invalid/x')).toThrow(/http or https/)
    expect(() => normalizeBaseUrl('nope')).toThrow(/not a URL/)
  })
})

describe('rateLimit', () => {
  it('reads Retry-After of a 429, in seconds or as a date', () => {
    const seconds = rateLimit({ status: 429, headers: new Headers({ 'retry-after': '30' }) })
    expect(seconds?.remaining).toBe(0)
    const wait = Date.parse(seconds?.resetAt ?? '') - Date.now()
    expect(wait).toBeGreaterThan(28_000)
    expect(wait).toBeLessThan(31_000)
    expect(
      rateLimit({
        status: 503,
        headers: new Headers({ 'retry-after': 'Wed, 16 Dec 2026 07:28:00 GMT' }),
      }),
    ).toEqual({ remaining: 0, resetAt: '2026-12-16T07:28:00.000Z' })
    expect(rateLimit({ status: 429, headers: new Headers() })).toEqual({ remaining: 0 })
  })

  it('gives nothing for another status', () => {
    expect(rateLimit({ status: 200, headers: new Headers({ 'retry-after': '5' }) })).toBeUndefined()
  })
})
