import type { OAuth2Spec } from '@biscuit-ts/core'
import { FAKE_ACCESS_TOKEN, harness, reply } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import {
  AUTHORIZE_URL,
  credentialsOfToken,
  identityOfToken,
  notion,
  TOKEN_URL,
} from '../src/index.js'
import { ADA_ID, bot, BOT_ID, WORKSPACE_ID } from './fixtures.js'

// `OauthTokenResponse` of api-endpoints/oauth.ts, hand-made. The tokens are fake.
const tokenResponse = {
  access_token: 'fake-notion-access-token-11aa22bb',
  token_type: 'bearer',
  refresh_token: 'fake-notion-refresh-token-33cc44dd',
  bot_id: BOT_ID,
  workspace_icon: null,
  workspace_name: 'Acme',
  workspace_id: WORKSPACE_ID,
  owner: { type: 'user', user: { object: 'user', id: ADA_ID } },
  duplicated_template_id: null,
}

describe('auth specs', () => {
  it('offers OAuth as an install and as a user grant, and a pasted token', () => {
    expect(notion.auth.map(spec => `${spec.type}:${spec.kind}`)).toEqual([
      'oauth2:install',
      'oauth2:user',
      'token:install',
    ])
    const spec = notion.auth[0] as OAuth2Spec
    expect(spec.authorizeUrl).toBe('https://api.notion.com/v1/oauth/authorize')
    expect(AUTHORIZE_URL).toBe(spec.authorizeUrl)
    expect(spec.tokenUrl).toBe('https://api.notion.com/v1/oauth/token')
    expect(spec.clientAuth).toBe('basic')
    expect(spec.extraAuthorizeParams).toEqual({ owner: 'user' })
    expect(spec.secrets).toEqual(['clientId', 'clientSecret'])
    expect(spec.scopes).toEqual([])
  })

  it('reads the account and the credentials from a token response', () => {
    expect(identityOfToken(tokenResponse)).toEqual({
      account: WORKSPACE_ID,
      accountLabel: 'Acme',
      scopes: [],
      meta: { workspaceId: WORKSPACE_ID, botId: BOT_ID, ownerType: 'user', ownerUserId: ADA_ID },
    })
    expect(credentialsOfToken(tokenResponse)).toEqual({
      accessToken: tokenResponse.access_token,
      refreshToken: tokenResponse.refresh_token,
      tokenType: 'bearer',
    })
    // `refresh_token` can be null.
    expect(
      credentialsOfToken({ ...tokenResponse, refresh_token: null }).refreshToken,
    ).toBeUndefined()
    expect(() => identityOfToken({})).toThrowError(/workspace_id/)
    expect(() => credentialsOfToken({})).toThrowError(/access_token/)
  })
})

describe('OAuth round trip', () => {
  it('starts with owner=user and completes with Basic client credentials', async () => {
    const h = await harness(notion, {
      connection: false,
      routes: service => service.on('POST', '/oauth/token', tokenResponse),
    })
    const redirectUri = 'https://app.example.test/callback/notion'
    const { url, state } = await h.biscuit.connections.start('notion', {
      caller: h.caller,
      redirectUri,
    })
    const start = new URL(url)
    expect(start.origin + start.pathname).toBe(AUTHORIZE_URL)
    expect(start.searchParams.get('owner')).toBe('user')
    expect(start.searchParams.get('response_type')).toBe('code')
    expect(start.searchParams.get('client_id')).toBe(h.secrets['clientId'])
    expect(start.searchParams.get('redirect_uri')).toBe(redirectUri)

    const connection = await h.biscuit.connections.complete(
      'notion',
      { code: 'fake-code', state },
      { redirectUri },
    )
    expect(connection).toMatchObject({
      connector: 'notion',
      kind: 'install',
      account: WORKSPACE_ID,
      accountLabel: 'Acme',
      status: 'backfill',
      meta: { botId: BOT_ID, ownerType: 'user', authIndex: 0 },
    })
    expect(JSON.stringify(connection)).not.toContain(tokenResponse.access_token)
    const [request] = h.service.requestsTo('POST', '/oauth/token')
    expect(request!.url.href).toBe(TOKEN_URL)
    const basic = Buffer.from(`${h.secrets['clientId']}:${h.secrets['clientSecret']}`).toString(
      'base64',
    )
    expect(request!.headers.get('authorization')).toBe(`Basic ${basic}`)
    // A JSON body, as the SDK sends it. The client id and secret are in the header only.
    expect(request!.headers.get('content-type')).toBe('application/json')
    expect(request!.body).toEqual({
      grant_type: 'authorization_code',
      code: 'fake-code',
      redirect_uri: redirectUri,
    })
    expect(await h.biscuit.connections.credentials(connection)).toMatchObject({
      accessToken: tokenResponse.access_token,
      refreshToken: tokenResponse.refresh_token,
    })

    // The grant of one person uses the same flow, as a `user` connection.
    const second = await h.biscuit.connections.start('notion', {
      caller: h.caller,
      redirectUri,
      kind: 'user',
    })
    const mine = await h.biscuit.connections.complete(
      'notion',
      { code: 'c2', state: second.state },
      { redirectUri },
    )
    expect(mine).toMatchObject({
      kind: 'user',
      userId: h.caller.userId,
      account: WORKSPACE_ID,
      meta: { authIndex: 1 },
    })
  })

  it('refreshes with the JSON body of the SDK and keeps the refresh token', async () => {
    const h = await harness(notion, {
      connection: { account: WORKSPACE_ID, kind: 'install', meta: { authIndex: 0 } },
      credentials: {
        accessToken: FAKE_ACCESS_TOKEN,
        refreshToken: 'fake-notion-refresh-token-33cc44dd',
        expiresAt: '2020-01-01T00:00:00.000Z',
      },
      routes: service =>
        service.on('POST', '/oauth/token', {
          ...tokenResponse,
          access_token: 'fake-notion-access-token-new-55ee',
          refresh_token: null,
        }),
    })
    const credentials = await h.biscuit.connections.credentials(h.connection)
    expect(credentials.accessToken).toBe('fake-notion-access-token-new-55ee')
    expect(credentials.refreshToken).toBe('fake-notion-refresh-token-33cc44dd')
    const [request] = h.service.requestsTo('POST', '/oauth/token')
    expect(request!.headers.get('content-type')).toContain('application/json')
    expect(request!.body).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'fake-notion-refresh-token-33cc44dd',
    })
    expect(request!.headers.get('authorization')).toMatch(/^Basic /)
  })

  it('reports a refused refresh with no token in the error', async () => {
    const h = await harness(notion, {
      connection: { account: WORKSPACE_ID, kind: 'install', meta: { authIndex: 0 } },
      credentials: {
        accessToken: FAKE_ACCESS_TOKEN,
        refreshToken: 'fake-notion-refresh-token-33cc44dd',
        expiresAt: '2020-01-01T00:00:00.000Z',
      },
      routes: service =>
        service.on(
          'POST',
          '/oauth/token',
          reply(
            { error: 'invalid_grant', echo: 'fake-notion-refresh-token-33cc44dd' },
            { status: 400 },
          ),
        ),
    })
    const error = await h.biscuit.connections
      .credentials(h.connection)
      .catch((caught: unknown) => caught as Error)
    expect(error).toBeInstanceOf(Error)
    expect(String((error as Error).message)).not.toContain('fake-notion-refresh-token')
    // A refused refresh is a lost grant.
    expect(error).toMatchObject({ code: 'NEEDS_REAUTH' })
    expect((await h.store.getConnection(h.caller.tenant, h.connection.id))?.status).toBe(
      'needs-reauth',
    )
  })
})

describe('a pasted integration token', () => {
  it('reads the workspace of the bot with GET /users/me', async () => {
    const h = await harness(notion, {
      connection: false,
      routes: service => service.on('GET', '/users/me', bot),
    })
    const connection = await h.biscuit.connections.createWithToken('notion', {
      caller: h.caller,
      credentials: { accessToken: 'fake-ntn-internal-token-77ff' },
    })
    expect(connection).toMatchObject({
      kind: 'install',
      account: WORKSPACE_ID,
      accountLabel: 'Acme',
      meta: { botId: BOT_ID, ownerType: 'workspace', authIndex: 2 },
    })
    const [request] = h.service.requestsTo('GET', '/users/me')
    expect(request!.headers.get('authorization')).toBe('Bearer fake-ntn-internal-token-77ff')
    expect(request!.headers.get('notion-version')).toBe('2025-09-03')
    expect(JSON.stringify(connection)).not.toContain('fake-ntn-internal-token')
  })

  it('refuses a token that Notion refuses', async () => {
    const h = await harness(notion, {
      connection: false,
      routes: service =>
        service.on(
          'GET',
          '/users/me',
          reply({ object: 'error', code: 'unauthorized' }, { status: 401 }),
        ),
    })
    await expect(
      h.biscuit.connections.createWithToken('notion', {
        caller: h.caller,
        credentials: { accessToken: 'fake-bad-token-000000' },
      }),
    ).rejects.toMatchObject({ code: 'NEEDS_REAUTH' })
  })
})
