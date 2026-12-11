import { isBiscuitError } from '@biscuit-ts/core'
import {
  FAKE_ACCESS_TOKEN,
  FAKE_REFRESH_TOKEN,
  FAKE_REFRESHED_TOKEN,
  harness,
  holdsSecret,
  type Harness,
} from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { createSlack, DEFAULT_BOT_SCOPES, DEFAULT_USER_SCOPES, slack } from '../src/index.js'
import { authTest, NOW, oauthToken, slackRoutes, TEAM, WORKSPACE_URL } from './helpers.js'

const now = (): Date => NOW
const connector = createSlack({ now })
const redirectUri = 'https://app.example.test/callback/slack'
const BOT_TOKEN = 'xoxb-fake-bot-token'
const USER_TOKEN = 'xoxp-fake-user-token'

/** `oauth.v2.access`, hand-made from OauthV2AccessResponse of the SDK. */
function tokenRoute(extra: Record<string, unknown> = {}) {
  return (service: Harness['service']): void => {
    slackRoutes(service)
    service.on('POST', '/api/oauth.v2.access', {
      ...oauthToken,
      access_token: BOT_TOKEN,
      authed_user: { ...oauthToken.authed_user, access_token: USER_TOKEN },
      ...extra,
    })
  }
}

const make = (routes = tokenRoute()): Promise<Harness> =>
  harness(connector, { connection: false, routes, now })

async function connect(h: Harness, kind: 'install' | 'user') {
  const { url, state } = await h.biscuit.connections.start('slack', {
    caller: h.caller,
    redirectUri,
    kind,
  })
  const connection = await h.biscuit.connections.complete(
    'slack',
    { code: 'fake-code', state },
    { redirectUri },
  )
  return { url: new URL(url), connection }
}

describe('the auth specs', () => {
  it('has an install and a user grant with OAuth v2, and two pasted tokens', () => {
    expect(slack.auth.map(spec => [spec.type, spec.kind])).toEqual([
      ['oauth2', 'install'],
      ['oauth2', 'user'],
      ['token', 'install'],
      ['token', 'user'],
    ])
    for (const spec of slack.auth.filter(item => item.type === 'oauth2')) {
      expect(spec).toMatchObject({
        authorizeUrl: 'https://slack.com/oauth/v2/authorize',
        tokenUrl: 'https://slack.com/api/oauth.v2.access',
        secrets: ['clientId', 'clientSecret'],
      })
    }
  })

  it('takes other scopes from the host app', () => {
    const custom = createSlack({ botScopes: ['chat:write'], userScopes: ['search:read'] })
    expect(custom.auth[0]).toMatchObject({ scopes: ['chat:write'] })
    expect(custom.auth[1]).toMatchObject({ extraAuthorizeParams: { user_scope: 'search:read' } })
  })
})

describe('bot install (kind install)', () => {
  it('asks for bot scopes in `scope` and stores the bot token', async () => {
    const h = await make()
    const { url, connection } = await connect(h, 'install')
    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2/authorize')
    expect(url.searchParams.get('scope')).toBe(DEFAULT_BOT_SCOPES.join(' '))
    expect(url.searchParams.has('user_scope')).toBe(false)

    expect(connection).toMatchObject({
      kind: 'install',
      account: TEAM,
      accountLabel: 'Acme',
      scopes: ['channels:read', 'channels:history', 'chat:write'],
      meta: {
        teamId: TEAM,
        appId: 'A0BISCUIT',
        botUserId: 'U0BOT',
        workspaceUrl: WORKSPACE_URL,
        authIndex: 0,
      },
    })
    expect(connection.userId).toBeUndefined()
    expect(holdsSecret(connection, [BOT_TOKEN, USER_TOKEN])).toBe(false)
    expect(await h.store.getCredentials(connection.id)).toEqual({
      accessToken: BOT_TOKEN,
      tokenType: 'bot',
    })

    const exchange = h.service.requestsTo('POST', '/api/oauth.v2.access')[0]
    expect(exchange?.body).toMatchObject({
      grant_type: 'authorization_code',
      code: 'fake-code',
      redirect_uri: redirectUri,
    })
    // `identify` reads the workspace URL with the new token, in a header.
    const test = h.service.requestsTo('POST', '/api/auth.test')[0]
    expect(test?.headers.get('authorization')).toBe(`Bearer ${BOT_TOKEN}`)
    expect(test?.url.search).toBe('')
  })

  it('uses the enterprise id as the account of an org-wide install', async () => {
    const h = await make(
      tokenRoute({ is_enterprise_install: true, enterprise: { id: 'E0ORG', name: 'Acme Corp' } }),
    )
    const { connection } = await connect(h, 'install')
    expect(connection).toMatchObject({
      account: 'E0ORG',
      meta: { enterpriseId: 'E0ORG', enterpriseInstall: true, teamId: TEAM },
    })
  })

  it('stores the refresh token and the expiry when token rotation is on', async () => {
    const h = await make(tokenRoute({ refresh_token: 'xoxe-1-fake-refresh', expires_in: 43_200 }))
    const { connection } = await connect(h, 'install')
    expect(await h.store.getCredentials(connection.id)).toEqual({
      accessToken: BOT_TOKEN,
      refreshToken: 'xoxe-1-fake-refresh',
      tokenType: 'bot',
      expiresAt: new Date(NOW.getTime() + 43_200_000).toISOString(),
    })
  })

  it('fails when Slack answers ok: false with HTTP 200', async () => {
    const h = await make(service =>
      service.on('POST', '/api/oauth.v2.access', { ok: false, error: 'invalid_code' }),
    )
    const error = await connect(h, 'install').catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect((error as Error).message).toContain('invalid_code')
    expect(await h.biscuit.connections.list(h.caller)).toEqual([])
  })

  it('still connects when auth.test fails: only the workspace URL is missing', async () => {
    const h = await make(service => {
      tokenRoute()(service)
      service.on('POST', '/api/auth.test', { ok: false, error: 'missing_scope' })
    })
    const { connection } = await connect(h, 'install')
    expect(connection.account).toBe(TEAM)
    expect(connection.meta).not.toHaveProperty('workspaceUrl')
  })
})

describe('user grant (kind user)', () => {
  it('asks for `user_scope` and stores the token under authed_user', async () => {
    const h = await make()
    const { url, connection } = await connect(h, 'user')
    expect(url.searchParams.get('user_scope')).toBe(DEFAULT_USER_SCOPES.join(','))
    expect(url.searchParams.has('scope')).toBe(false)
    expect(connection).toMatchObject({
      kind: 'user',
      userId: 'user-1',
      account: TEAM,
      scopes: ['search:read', 'channels:history'],
      meta: { userId: 'U0ADA', authIndex: 1 },
    })
    expect(connection.meta).not.toHaveProperty('botUserId')
    expect(await h.store.getCredentials(connection.id)).toEqual({
      accessToken: USER_TOKEN,
      tokenType: 'user',
    })
  })

  it('fails when the answer has no user token', async () => {
    const h = await make(tokenRoute({ authed_user: { id: 'U0ADA' } }))
    const error = await connect(h, 'user').catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
  })
})

describe('pasted tokens', () => {
  it('checks a bot token with auth.test and reads the account', async () => {
    const h = await make()
    const connection = await h.biscuit.connections.createWithToken('slack', {
      caller: h.caller,
      kind: 'install',
      credentials: { accessToken: BOT_TOKEN },
    })
    expect(connection).toMatchObject({
      kind: 'install',
      account: TEAM,
      accountLabel: 'Acme',
      meta: { teamId: TEAM, userId: 'U0BOT', botId: 'B0BOT', workspaceUrl: WORKSPACE_URL },
    })
    expect(authTest.team_id).toBe(TEAM)
  })

  it('takes a user token as a user connection', async () => {
    const h = await make()
    const connection = await h.biscuit.connections.createWithToken('slack', {
      caller: h.caller,
      kind: 'user',
      credentials: { accessToken: USER_TOKEN },
    })
    expect(connection).toMatchObject({ kind: 'user', userId: 'user-1', account: TEAM })
  })

  it('refuses a token that Slack does not know, and does not echo it', async () => {
    const h = await make(service =>
      service.on('POST', '/api/auth.test', { ok: false, error: 'invalid_auth' }),
    )
    const error = await h.biscuit.connections
      .createWithToken('slack', { caller: h.caller, credentials: { accessToken: BOT_TOKEN } })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'NEEDS_REAUTH')).toBe(true)
    expect(holdsSecret(error, [BOT_TOKEN])).toBe(false)
  })
})

describe('token rotation', () => {
  const expired = {
    accessToken: FAKE_ACCESS_TOKEN,
    refreshToken: FAKE_REFRESH_TOKEN,
    expiresAt: new Date(NOW.getTime() - 1000).toISOString(),
  }
  const rotating = (routes: (service: Harness['service']) => void): Promise<Harness> =>
    harness(connector, {
      connection: { account: TEAM, kind: 'install', meta: { authIndex: 0 } },
      credentials: expired,
      routes,
      now,
    })

  it('refreshes an expired token before a call and stores the new pair', async () => {
    const h = await rotating(service => {
      slackRoutes(service)
      service.on('POST', '/api/oauth.v2.access', {
        ok: true,
        access_token: FAKE_REFRESHED_TOKEN,
        refresh_token: 'xoxe-1-next-refresh',
        expires_in: 43_200,
        token_type: 'bot',
      })
    })
    await h.run('slack.auth.test', {})
    const [refresh, call] = h.service.requests
    expect(refresh?.body).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: FAKE_REFRESH_TOKEN,
    })
    expect(call?.headers.get('authorization')).toBe(`Bearer ${FAKE_REFRESHED_TOKEN}`)
    expect(await h.store.getCredentials(h.connection.id)).toEqual({
      accessToken: FAKE_REFRESHED_TOKEN,
      refreshToken: 'xoxe-1-next-refresh',
      tokenType: 'bot',
      expiresAt: new Date(NOW.getTime() + 43_200_000).toISOString(),
    })
  })

  it('refreshes and sends the call again when Slack answers token_expired', async () => {
    let calls = 0
    const h = await harness(connector, {
      connection: { account: TEAM, kind: 'install', meta: { authIndex: 0 } },
      // The stored expiry is in the future, so only the answer of Slack starts the refresh.
      credentials: { ...expired, expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString() },
      now,
      routes: service => {
        service.on('POST', '/api/oauth.v2.access', {
          ok: true,
          access_token: FAKE_REFRESHED_TOKEN,
          refresh_token: 'xoxe-1-next-refresh',
          expires_in: 43_200,
          token_type: 'bot',
        })
        service.on('POST', '/api/auth.test', () => {
          calls += 1
          return calls === 1 ? { ok: false, error: 'token_expired' } : authTest
        })
      },
    })
    await h.run('slack.auth.test', {})
    const tokens = h.service.requests.map(request => request.headers.get('authorization'))
    expect(h.service.requests.map(request => request.path)).toEqual([
      '/api/auth.test',
      '/api/oauth.v2.access',
      '/api/auth.test',
    ])
    expect(tokens[0]).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`)
    expect(tokens[2]).toBe(`Bearer ${FAKE_REFRESHED_TOKEN}`)
    expect((await h.biscuit.connections.get(h.caller, h.connection.id)).status).toBe('live')
  })

  it('marks the connection needs-reauth when Slack refuses the refresh', async () => {
    const h = await rotating(service =>
      service.on('POST', '/api/oauth.v2.access', { ok: false, error: 'invalid_refresh_token' }),
    )
    const error = await h.run('slack.auth.test', {}).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'NEEDS_REAUTH')).toBe(true)
    expect((await h.biscuit.connections.get(h.caller, h.connection.id)).status).toBe('needs-reauth')
  })

  it('keeps the connection when the token URL fails with a 5xx', async () => {
    const h = await rotating(service => service.on('POST', '/api/oauth.v2.access', { ok: true }))
    h.service.serverError({ status: 503, times: 1, path: '/api/oauth.v2.access' })
    const error = await h.run('slack.auth.test', {}).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect((await h.biscuit.connections.get(h.caller, h.connection.id)).status).not.toBe(
      'needs-reauth',
    )
  })
})
