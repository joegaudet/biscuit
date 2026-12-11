import { harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { lumberyard, normalizeBaseUrl } from '../src/index.js'
import { ACCOUNT, BASE_URL, FAKE_KB_TOKEN, ORG, lumberyardRoutes } from './fake-lumberyard.js'

const connect = async (settings: Record<string, string>, accessToken = FAKE_KB_TOKEN) => {
  const h = await harness(lumberyard, {
    connection: false,
    serviceOptions: { baseUrl: BASE_URL },
    settings,
    routes: service => void lumberyardRoutes(service),
  })
  const connection = h.biscuit.connections.createWithToken('lumberyard', {
    caller: h.caller,
    credentials: { accessToken },
  })
  return { h, connection }
}

describe('token auth', () => {
  it('connects with a pasted token, which a read of the notes proves', async () => {
    const { h, connection: pending } = await connect({ baseUrl: `${BASE_URL}/`, org: ORG })
    const connection = await pending
    expect(connection.kind).toBe('install')
    expect(connection.account).toBe(ACCOUNT)
    expect(connection.accountLabel).toBe(`Ember Workbench (${ACCOUNT})`)
    expect(connection.scopes).toEqual(['threads:read', 'documents:read'])
    expect(connection.meta).toMatchObject({ baseUrl: BASE_URL, org: ORG })
    expect(JSON.stringify(connection)).not.toContain(FAKE_KB_TOKEN)
    const [proof] = h.service.requestsTo('GET', '/api/documents')
    expect(proof?.headers.get('authorization')).toBe(`Bearer ${FAKE_KB_TOKEN}`)
    // The public index gets no token.
    const [index] = h.service.requestsTo('GET', '/api/index')
    expect(index?.headers.get('authorization')).toBeNull()
    // The new connection then reads with the same token.
    const out = (await h.run('lumberyard.threads.list', {}, { connectionId: connection.id })) as {
      data: unknown[]
    }
    expect(out.data).toHaveLength(3)
  })

  it('asks for a new token when the server does not know the token', async () => {
    const { connection } = await connect({ baseUrl: BASE_URL }, 'kb_unknown-token-of-a-test')
    const error = (await connection.catch((e: unknown) => e)) as { code?: string; message: string }
    expect(error.code).toBe('NEEDS_REAUTH')
    expect(error.message).toContain('KB_API_TOKENS')
    expect(error.message).not.toContain('kb_unknown')
  })

  it('takes baseUrl and org from the settings of the connection', async () => {
    // The connector has no settings. Each connection names its own server and team.
    const h = await harness(lumberyard, {
      connection: false,
      serviceOptions: { baseUrl: BASE_URL },
      routes: service => void lumberyardRoutes(service),
    })
    const connection = await h.biscuit.connections.createWithToken('lumberyard', {
      caller: h.caller,
      credentials: { accessToken: FAKE_KB_TOKEN },
      settings: { baseUrl: `${BASE_URL}/`, org: ORG },
    })
    expect(connection.account).toBe(ACCOUNT)
    expect(connection.meta).toMatchObject({ baseUrl: BASE_URL, org: ORG })
    const out = (await h.run('lumberyard.threads.list', {}, { connectionId: connection.id })) as {
      data: unknown[]
    }
    expect(out.data).toHaveLength(3)
  })

  it('prefers the settings of the connection to the connector settings', async () => {
    const h = await harness(lumberyard, {
      connection: false,
      serviceOptions: { baseUrl: BASE_URL },
      settings: { baseUrl: 'https://other.invalid', org: 'other-team' },
      routes: service => void lumberyardRoutes(service),
    })
    const connection = await h.biscuit.connections.createWithToken('lumberyard', {
      caller: h.caller,
      credentials: { accessToken: FAKE_KB_TOKEN },
      settings: { baseUrl: BASE_URL, org: ORG },
    })
    expect(connection.meta).toMatchObject({ baseUrl: BASE_URL, org: ORG })
  })

  it('needs the setting baseUrl', async () => {
    const { h, connection } = await connect({})
    await expect(connection).rejects.toMatchObject({ code: 'CONFIG' })
    expect(h.service.requests).toHaveLength(0)
  })

  it('refuses a base URL with a path, a query or another scheme', () => {
    expect(normalizeBaseUrl('https://kb.example.com/')).toBe('https://kb.example.com')
    expect(normalizeBaseUrl('http://localhost:8787')).toBe('http://localhost:8787')
    for (const bad of [
      'https://kb.example.com/api',
      'https://kb.example.com/?a=1',
      'https://user:pw@kb.example.com',
      'ftp://kb.example.com',
      'not a url',
    ]) {
      expect(() => normalizeBaseUrl(bad), bad).toThrow(/baseUrl/)
    }
  })

  it('refuses an org setting that is not a slug', async () => {
    const { connection } = await connect({ baseUrl: BASE_URL, org: 'Not A Slug' })
    await expect(connection).rejects.toMatchObject({ code: 'CONFIG' })
  })
})
