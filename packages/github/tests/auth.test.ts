import { createVerify } from 'node:crypto'
import { isBiscuitError } from '@biscuit-ts/core'
import { harness, reply, type FakeService } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { appJwt, AUTH_INDEX, githubConnector } from '../src/base.js'
import { body, fixtures, testKeyPair } from './helpers.js'

const now = () => new Date('2026-12-11T00:00:00Z')
const connector = githubConnector({ actions: [], now })
const redirectUri = 'https://app.example.test/callback'
const TOKEN_URL = 'https://github.com/login/oauth/access_token'
const keys = testKeyPair()
// With no connection, the harness cannot read the base URL of the connector.
const api = { baseUrl: 'https://api.github.com' }

// Hand-made, after the GitHub docs for a GitHub App user token ("Refreshing user access
// tokens"): the field names are real, the values are not. Not checked against the service.
const userToken = {
  access_token: 'ghu_fake-user-token-0001',
  expires_in: 28800,
  refresh_token: 'ghr_fake-refresh-token-0001',
  refresh_token_expires_in: 15897600,
  scope: '',
  token_type: 'bearer',
}

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>
}

describe('auth: the three specs', () => {
  it('has an OAuth grant, an app install and a pasted token, in the order of AUTH_INDEX', () => {
    expect(connector.auth.map(spec => [spec.type, spec.kind])).toEqual([
      ['oauth2', 'user'],
      ['custom', 'install'],
      ['token', 'user'],
    ])
    expect(connector.auth[AUTH_INDEX.oauth]).toMatchObject({
      authorizeUrl: 'https://github.com/login/oauth/authorize',
      tokenUrl: TOKEN_URL,
      secrets: ['clientId', 'clientSecret'],
    })
    expect(connector.auth[AUTH_INDEX.install]?.secrets).toEqual([
      'appId',
      'privateKey',
      'clientId',
      'clientSecret',
    ])
  })
})

describe('auth: the grant of a person', () => {
  const routes = (service: FakeService): void => {
    service.on('POST', TOKEN_URL, userToken).on('GET', '/user', fixtures['api/user.get'])
  }

  it('makes the round trip and stores an expiring token with its refresh token', async () => {
    const h = await harness(connector, { connection: false, serviceOptions: api, routes, now })
    const { url, state } = await h.biscuit.connections.start('github', {
      caller: h.caller,
      redirectUri,
    })
    const start = new URL(url)
    expect(`${start.origin}${start.pathname}`).toBe('https://github.com/login/oauth/authorize')
    expect(start.searchParams.get('client_id')).toBe(h.secrets['clientId'])
    expect(start.searchParams.get('scope')).toBe('repo read:org read:user user:email')

    const connection = await h.biscuit.connections.complete(
      'github',
      { code: 'fake-code', state },
      { redirectUri },
    )
    expect(connection).toMatchObject({
      kind: 'user',
      account: 'octocat',
      accountLabel: 'monalisa octocat (octocat)',
    })
    expect(JSON.stringify(connection)).not.toContain('ghu_')
    expect(await h.store.getCredentials(connection.id)).toEqual({
      accessToken: userToken.access_token,
      refreshToken: userToken.refresh_token,
      expiresAt: '2026-12-11T08:00:00.000Z',
      tokenType: 'bearer',
      extra: { refreshTokenExpiresAt: '2027-06-13T00:00:00.000Z' },
    })
    const [exchange] = h.service.requestsTo('POST', TOKEN_URL)
    expect(exchange?.body).toMatchObject({ grant_type: 'authorization_code', code: 'fake-code' })
    expect(h.service.requestsTo('GET', '/user')[0]?.headers.get('authorization')).toBe(
      `Bearer ${userToken.access_token}`,
    )
    h.verify()
  })

  it('fails when GitHub answers 200 with an error', async () => {
    const h = await harness(connector, {
      connection: false,
      serviceOptions: api,
      routes: service => service.on('POST', TOKEN_URL, { error: 'bad_verification_code' }),
    })
    const { state } = await h.biscuit.connections.start('github', { caller: h.caller, redirectUri })
    const error = await h.biscuit.connections
      .complete('github', { code: 'old', state }, { redirectUri })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect(String(error)).toContain('bad_verification_code')
  })

  const expired = {
    connection: { kind: 'user', account: 'octocat', meta: { authIndex: 0 } },
    credentials: {
      accessToken: 'ghu_fake-old-token-0000',
      refreshToken: 'ghr_fake-old-refresh-0000',
      expiresAt: '2026-12-10T23:59:00.000Z',
    },
  } as const

  it('refreshes a token that ends soon, and keeps the new refresh token', async () => {
    const h = await harness(connector, { ...expired, routes, now })
    const credentials = await h.biscuit.connections.credentials(h.connection)
    expect(credentials).toMatchObject({
      accessToken: userToken.access_token,
      refreshToken: userToken.refresh_token,
      expiresAt: '2026-12-11T08:00:00.000Z',
    })
    const [refresh] = h.service.requestsTo('POST', TOKEN_URL)
    expect(refresh?.body).toEqual({
      client_id: h.secrets['clientId'],
      client_secret: h.secrets['clientSecret'],
      grant_type: 'refresh_token',
      refresh_token: 'ghr_fake-old-refresh-0000',
    })
    expect(await h.store.getCredentials(h.connection.id)).toMatchObject({
      refreshToken: userToken.refresh_token,
    })
  })

  it('asks the person to connect again when the refresh token is refused', async () => {
    const h = await harness(connector, {
      ...expired,
      now,
      routes: service => service.on('POST', TOKEN_URL, { error: 'bad_refresh_token' }),
    })
    const error = await h.biscuit.connections
      .credentials(h.connection)
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'NEEDS_REAUTH')).toBe(true)
    expect(String(error)).not.toContain('ghr_')
    expect((await h.biscuit.connections.get(h.caller, h.connection.id)).status).toBe('needs-reauth')
  })

  it('keeps the connection when the token URL is down', async () => {
    const h = await harness(connector, {
      ...expired,
      now,
      routes: service =>
        service.on('POST', TOKEN_URL, () => reply({ message: 'down' }, { status: 503 })),
    })
    const error = await h.biscuit.connections
      .credentials(h.connection)
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect((await h.biscuit.connections.get(h.caller, h.connection.id)).status).toBe('live')
  })
})

describe('auth: a GitHub App install', () => {
  const secrets = { appId: '12345', privateKey: keys.privateKey }
  const settings = { appSlug: 'biscuit-test' }
  const bearers: string[] = []
  const routes = (service: FakeService): void => {
    service
      .on('POST', TOKEN_URL, userToken)
      .on('GET', '/user/installations', fixtures['api/user.installations'])
      .on('GET', '/app/installations/{id}', request => {
        bearers.push(request.headers.get('authorization') ?? '')
        return { ...body('api/app.installation'), id: Number(request.params['id']) }
      })
      .on('POST', '/app/installations/{id}/access_tokens', request => {
        bearers.push(request.headers.get('authorization') ?? '')
        // The example of the schema, with a time that is not in the past.
        return reply(
          { ...body('api/app.installation-token'), expires_at: '2026-12-11T01:00:00Z' },
          { status: 201 },
        )
      })
  }
  const start = (over: Record<string, unknown> = {}) =>
    harness(connector, {
      connection: false,
      serviceOptions: api,
      routes,
      secrets,
      settings: { ...settings, ...over },
      now,
    })

  it('signs an RS256 JWT that the public key verifies', () => {
    const jwt = appJwt('12345', keys.privateKey, now())
    const [header, payload, signature] = jwt.split('.') as [string, string, string]
    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' })
    const seconds = now().getTime() / 1000
    expect(decode(payload)).toEqual({ iat: seconds - 60, exp: seconds + 540, iss: '12345' })
    const verified = createVerify('RSA-SHA256')
      .update(`${header}.${payload}`)
      .verify(keys.publicKey, signature, 'base64url')
    expect(verified).toBe(true)
    // A key with `\n` as two characters, as an environment variable has it.
    expect(appJwt('12345', keys.privateKey.replaceAll('\n', '\\n'), now())).toBe(jwt)
  })

  it('reports a bad key with no key text in the error', () => {
    expect(() => appJwt('12345', 'not a key')).toThrow(/privateKey/)
  })

  it('starts at the install page of the app', async () => {
    const h = await start()
    const { url, state } = await h.biscuit.connections.start('github', {
      caller: h.caller,
      redirectUri,
      kind: 'install',
    })
    expect(url).toBe(
      `https://github.com/apps/biscuit-test/installations/new?state=${encodeURIComponent(state)}`,
    )
    const none = await harness(connector, { connection: false, serviceOptions: api, secrets })
    const error = await none.biscuit.connections
      .start('github', { caller: none.caller, redirectUri, kind: 'install' })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'CONFIG')).toBe(true)
  })

  it('completes with installation_id: checks the person, then gets an installation token', async () => {
    bearers.length = 0
    const h = await start()
    const { state } = await h.biscuit.connections.start('github', {
      caller: h.caller,
      redirectUri,
      kind: 'install',
    })
    const connection = await h.biscuit.connections.complete(
      'github',
      { installation_id: '1', setup_action: 'install', code: 'fake-code', state },
      { redirectUri },
    )
    expect(connection).toMatchObject({
      kind: 'install',
      account: '1',
      accountLabel: 'octocat',
      scopes: ['checks:write', 'metadata:read', 'contents:read'],
      meta: {
        installationId: 1,
        login: 'octocat',
        targetType: 'Organization',
        repositorySelection: 'selected',
        authIndex: 1,
      },
    })
    expect(await h.store.getCredentials(connection.id)).toEqual({
      accessToken: 'ghs_16C7e42F292c6912E7710c838347Ae178B4a', // The example token of the schema.
      expiresAt: '2026-12-11T01:00:00Z',
      tokenType: 'bearer',
    })
    // Both app calls carry the JWT, and the user token is not stored.
    expect(bearers).toHaveLength(2)
    for (const bearer of bearers)
      expect(decode(bearer.split('.')[1]!)).toMatchObject({ iss: '12345' })
    expect(JSON.stringify(connection)).not.toContain('ghu_')
    expect(
      h.service.requestsTo('GET', '/user/installations')[0]?.headers.get('authorization'),
    ).toBe(`Bearer ${userToken.access_token}`)
    h.verify()
  })

  it('refuses an installation that the person cannot reach', async () => {
    const h = await start()
    const { state } = await h.biscuit.connections.start('github', {
      caller: h.caller,
      redirectUri,
      kind: 'install',
    })
    // The example list has the installations 1 and 3.
    const error = await h.biscuit.connections
      .complete('github', { installation_id: '2', code: 'fake-code', state }, { redirectUri })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'REFUSED')).toBe(true)
    expect(h.service.requestsTo('POST', '/app/installations/{id}/access_tokens')).toHaveLength(0)
  })

  it('refuses a callback with no code, unless the host app allows it', async () => {
    const strict = await start()
    const first = await strict.biscuit.connections.start('github', {
      caller: strict.caller,
      redirectUri,
      kind: 'install',
    })
    const error = await strict.biscuit.connections
      .complete('github', { installation_id: '1', state: first.state }, { redirectUri })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'REFUSED')).toBe(true)
    expect(strict.service.requests).toHaveLength(0)

    const open = await start({ allowUnverifiedInstall: true })
    const second = await open.biscuit.connections.start('github', {
      caller: open.caller,
      redirectUri,
      kind: 'install',
    })
    const connection = await open.biscuit.connections.complete(
      'github',
      { installation_id: '1', state: second.state },
      { redirectUri },
    )
    expect(connection.account).toBe('1')
  })

  it('refuses an installation_id that is not a number, and a pending request', async () => {
    const h = await start()
    const bad: Record<string, string>[] = [
      { installation_id: '1/../2' },
      { setup_action: 'request' },
    ]
    for (const params of bad) {
      const { state } = await h.biscuit.connections.start('github', {
        caller: h.caller,
        redirectUri,
        kind: 'install',
      })
      const error = await h.biscuit.connections
        .complete('github', { ...params, code: 'c', state }, { redirectUri })
        .catch((caught: unknown) => caught)
      expect(isBiscuitError(error, 'INVALID_INPUT')).toBe(true)
    }
    expect(h.service.requests).toHaveLength(0)
  })

  const install = {
    kind: 'install',
    account: '1',
    meta: { installationId: 1, authIndex: 1 },
  } as const

  it('gets a new installation token before the old one ends', async () => {
    const h = await harness(connector, {
      routes,
      secrets,
      now,
      connection: install,
      credentials: {
        accessToken: 'ghs_fake-old-install-token',
        expiresAt: '2026-12-11T00:00:30.000Z',
      },
    })
    const credentials = await h.biscuit.connections.credentials(h.connection)
    expect(credentials).toMatchObject({
      accessToken: 'ghs_16C7e42F292c6912E7710c838347Ae178B4a',
      expiresAt: '2026-12-11T01:00:00Z',
    })
    expect(h.service.requestsTo('POST', '/app/installations/{id}/access_tokens')).toHaveLength(1)
    // A token with time left is used as it is.
    await h.biscuit.connections.credentials(h.connection)
    expect(h.service.requestsTo('POST', '/app/installations/{id}/access_tokens')).toHaveLength(1)
  })

  it('needs a new install when the app was removed', async () => {
    const h = await harness(connector, {
      secrets,
      now,
      connection: install,
      credentials: {
        accessToken: 'ghs_fake-old-install-token',
        expiresAt: '2026-12-10T00:00:00.000Z',
      },
      routes: service =>
        service.on('POST', '/app/installations/{id}/access_tokens', () =>
          reply({ message: 'Not Found' }, { status: 404 }),
        ),
    })
    const error = await h.biscuit.connections
      .credentials(h.connection)
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'NEEDS_REAUTH')).toBe(true)
  })
})

describe('auth: a pasted token', () => {
  it('reads the account and the scopes of the token', async () => {
    const h = await harness(connector, {
      connection: false,
      serviceOptions: api,
      routes: service =>
        service.on('GET', '/user', () =>
          reply(body('api/user.get'), { headers: { 'x-oauth-scopes': 'repo, read:org' } }),
        ),
    })
    const connection = await h.biscuit.connections.createWithToken('github', {
      caller: h.caller,
      credentials: { accessToken: 'ghp_fake-personal-token-0001' },
    })
    expect(connection).toMatchObject({
      kind: 'user',
      account: 'octocat',
      scopes: ['repo', 'read:org'],
    })
    expect(JSON.stringify(connection)).not.toContain('ghp_')
  })

  it('refuses a token that GitHub does not know, with no token in the error', async () => {
    const h = await harness(connector, {
      connection: false,
      serviceOptions: api,
      routes: service =>
        service.on('GET', '/user', () => reply({ message: 'Bad credentials' }, { status: 401 })),
    })
    const error = await h.biscuit.connections
      .createWithToken('github', {
        caller: h.caller,
        credentials: { accessToken: 'ghp_fake-personal-token-0002' },
      })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect(JSON.stringify(error) + String(error)).not.toContain('ghp_')
  })

  it('connects a GitHub Enterprise Server from the baseUrl setting', async () => {
    const h = await harness(connector, {
      connection: false,
      settings: { baseUrl: 'https://github.example.com' },
      serviceOptions: { baseUrl: 'https://github.example.com/api/v3' },
      routes: service =>
        service
          .on('GET', '/user', fixtures['api/user.get'])
          .on('GET', '/repos/{owner}/{repo}', fixtures['api/repos.get']),
    })
    const connection = await h.biscuit.connections.createWithToken('github', {
      caller: h.caller,
      credentials: { accessToken: 'ghp_fake-personal-token-0003' },
    })
    expect(connection.meta).toMatchObject({ baseUrl: 'https://github.example.com' })
    // The stored base URL sends each later request to the server.
    await h.biscuit.http(connection).request({ url: '/repos/octocat/Hello-World' })
    expect(h.service.requests.at(-1)?.url.href).toBe(
      'https://github.example.com/api/v3/repos/octocat/Hello-World',
    )
    h.verify()
  })
})
