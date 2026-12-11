import { harness } from '@biscuit-ts/test-support'
import type { Connection, Credentials } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { AUTH_INDEX, authorizationValue, authorize, linear, UNVERIFIED } from '../src/index.js'
import { ORG_ID, SDL } from './fixtures.js'
import { routes } from './routes.js'

const REDIRECT = 'https://app.test/callback'
const serviceOptions = SDL === undefined ? {} : { graphqlSchema: SDL }
// Made-up tokens. The prefixes are the ones that the docs of Linear name (not verified).
const API_KEY = 'lin_api_FAKE0000000000000000000000000000'
const OAUTH_TOKEN = 'lin_oauth_FAKE000000000000000000000000'

function header(credentials: Credentials, meta: Connection['meta'] = {}): string | null {
  const request = { url: new URL('https://api.linear.app/graphql'), headers: new Headers() }
  authorize(request, credentials, { meta } as Connection)
  return request.headers.get('authorization')
}

describe('authorize', () => {
  it('sends a pasted API key with no Bearer word', () => {
    expect(header({ accessToken: API_KEY }, { authIndex: AUTH_INDEX.installKey })).toBe(API_KEY)
    expect(header({ accessToken: API_KEY }, { authIndex: AUTH_INDEX.userKey })).toBe(API_KEY)
    // The prefix decides, also when the connection says something else.
    expect(header({ accessToken: API_KEY, tokenType: 'Bearer' }, { authIndex: 0 })).toBe(API_KEY)
    expect(header({ accessToken: 'opaque-key-123' }, { authIndex: AUTH_INDEX.installKey })).toBe(
      'opaque-key-123',
    )
  })

  it('sends an OAuth token with Bearer', () => {
    expect(header({ accessToken: 'opaque-token', tokenType: 'bearer' }, { authIndex: 0 })).toBe(
      'Bearer opaque-token',
    )
    expect(header({ accessToken: 'opaque-token' }, { authIndex: AUTH_INDEX.appOAuth })).toBe(
      'Bearer opaque-token',
    )
    // A person pasted an OAuth token in the API key field.
    expect(header({ accessToken: OAUTH_TOKEN }, { authIndex: AUTH_INDEX.installKey })).toBe(
      `Bearer ${OAUTH_TOKEN}`,
    )
    expect(header({ accessToken: 'opaque-token' })).toBe('Bearer opaque-token')
  })

  it('sets no header with no token', () => {
    expect(header({})).toBeNull()
    expect(authorizationValue('x', { pasted: true })).toBe('x')
  })
})

describe('the auth specs', () => {
  it('has a person grant, an app install and two pasted keys, in a fixed order', () => {
    expect(linear.auth.map(spec => [spec.type, spec.kind])).toEqual([
      ['oauth2', 'user'],
      ['oauth2', 'install'],
      ['token', 'install'],
      ['token', 'user'],
    ])
    const [user, app] = linear.auth
    expect(user).toMatchObject({
      authorizeUrl: UNVERIFIED.authorizeUrl,
      tokenUrl: UNVERIFIED.tokenUrl,
      secrets: ['clientId', 'clientSecret'],
    })
    expect(app).toMatchObject({ extraAuthorizeParams: { actor: 'app' } })
    // A real scope list, and the separator of Linear. No one-element workaround.
    expect(user).toMatchObject({ scopes: ['read', 'write'], scopeSeparator: ',' })
    expect(app).toMatchObject({ scopes: ['read', 'write'], scopeSeparator: ',' })
  })

  it('starts the OAuth flow of a person with the scopes joined by commas', async () => {
    const h = await harness(linear, { routes, connection: false })
    const { url } = await h.biscuit.connections.start('linear', {
      caller: h.caller,
      redirectUri: REDIRECT,
      kind: 'user',
    })
    const start = new URL(url)
    expect(`${start.origin}${start.pathname}`).toBe('https://linear.app/oauth/authorize')
    expect(start.searchParams.get('scope')).toBe('read,write')
    expect(start.searchParams.get('response_type')).toBe('code')
    expect(start.searchParams.get('actor')).toBeNull()
  })

  it('completes the app install round trip and stores the workspace as the account', async () => {
    const h = await harness(linear, { routes, serviceOptions, connection: false })
    h.service.on('POST', UNVERIFIED.tokenUrl, {
      access_token: OAUTH_TOKEN,
      token_type: 'Bearer',
      expires_in: 86399,
      scope: 'read write',
    })
    const { url, state } = await h.biscuit.connections.start('linear', {
      caller: h.caller,
      redirectUri: REDIRECT,
      kind: 'install',
    })
    expect(new URL(url).searchParams.get('actor')).toBe('app')
    const connection = await h.biscuit.connections.complete(
      'linear',
      { code: 'code-1', state },
      { redirectUri: REDIRECT },
    )
    expect(connection).toMatchObject({
      kind: 'install',
      account: ORG_ID,
      accountLabel: 'Acme',
      scopes: ['read', 'write'],
      meta: { urlKey: 'acme', viewerId: 'user-ada', authIndex: AUTH_INDEX.appOAuth },
    })
    expect(JSON.stringify(connection)).not.toContain(OAUTH_TOKEN)
    const exchange = h.service.requestsTo('POST', UNVERIFIED.tokenUrl)[0]
    expect(exchange?.body).toMatchObject({ grant_type: 'authorization_code', code: 'code-1' })
    const identity = h.service.requests.at(-1)
    expect(identity?.headers.get('authorization')).toBe(`Bearer ${OAUTH_TOKEN}`)

    // An action of the new connection sends the token with Bearer.
    await h.biscuit.run('linear.viewer.get', {}, h.caller, { connectionId: connection.id })
    expect(h.service.requests.at(-1)?.headers.get('authorization')).toBe(`Bearer ${OAUTH_TOKEN}`)
    h.verify()
  })

  it('connects with a pasted API key and sends it raw', async () => {
    const h = await harness(linear, { routes, serviceOptions, connection: false })
    const connection = await h.biscuit.connections.createWithToken('linear', {
      caller: h.caller,
      credentials: { accessToken: API_KEY },
    })
    expect(connection).toMatchObject({
      kind: 'install',
      account: ORG_ID,
      meta: { authIndex: AUTH_INDEX.installKey, urlKey: 'acme' },
    })
    expect(h.service.requests[0]?.headers.get('authorization')).toBe(API_KEY)
    await h.biscuit.run('linear.viewer.get', {}, h.caller, { connectionId: connection.id })
    expect(h.service.requests.at(-1)?.headers.get('authorization')).toBe(API_KEY)
    expect(JSON.stringify(connection)).not.toContain(API_KEY)
  })

  it('refuses a key that Linear refuses, with no key in the error', async () => {
    const h = await harness(linear, { routes, connection: false })
    h.service.unauthorized()
    const error = await h.biscuit.connections
      .createWithToken('linear', { caller: h.caller, credentials: { accessToken: API_KEY } })
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'NEEDS_REAUTH' })
    expect(JSON.stringify(error) + String(error)).not.toContain(API_KEY)
    await expect(
      h.biscuit.connections.createWithToken('linear', { caller: h.caller, credentials: {} }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})
