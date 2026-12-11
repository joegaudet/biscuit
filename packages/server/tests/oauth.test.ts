import { describe, expect, it } from 'vitest'
import type { BiscuitHandler, ConnectResult } from '../src/index.js'
import {
  adminA,
  alice,
  bob,
  call,
  CLIENT_SECRET,
  cookieOf,
  isAdmin,
  rig,
  type Checked,
} from './helpers.js'

const AFTER = '/settings/connections'

async function start(handler: BiscuitHandler, as = alice, body: unknown = {}): Promise<Checked> {
  return call(handler, 'POST', '/connections/acme/start', { as, body })
}

function stateOf(started: Checked): string {
  return new URL(started.body.url).searchParams.get('state') as string
}

function callback(
  handler: BiscuitHandler,
  query: Record<string, string>,
  cookie?: string,
  headers: Record<string, string> = {},
): Promise<Checked> {
  return call(handler, 'GET', `/connections/acme/callback?${new URLSearchParams(query)}`, {
    headers: { ...(cookie === undefined ? {} : { cookie }), ...headers },
  })
}

describe('the OAuth flow', () => {
  it('starts: the URL of the service, and a cookie that holds the state', async () => {
    const { handler } = rig({ afterConnect: AFTER })
    const started = await start(handler)
    expect(started.status).toBe(200)
    expect(Object.keys(started.body)).toEqual(['url'])
    const url = new URL(started.body.url)
    expect(url.origin + url.pathname).toBe('https://acme.test/oauth/authorize')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://app.test/biscuit/connections/acme/callback',
    )
    expect(url.searchParams.get('client_id')).toBe('client-id-1')
    const [cookie] = started.headers.getSetCookie()
    expect(cookie).toMatch(
      /^biscuit-oauth-acme=[\w-]+\.[\w-]+; Max-Age=600; Path=\/; HttpOnly; SameSite=Lax$/,
    )
  })

  it('uses a Secure __Host- cookie on HTTPS', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({ publicUrl: 'https://app.test' })
    const started = await start(handler)
    const [cookie] = started.headers.getSetCookie()
    expect(cookie).toMatch(/^__Host-biscuit-oauth-acme=/)
    expect(cookie).toContain('; Secure')
    expect(new URL(started.body.url).searchParams.get('redirect_uri')).toBe(
      'https://app.test/biscuit/connections/acme/callback',
    )
  })

  it('completes the round trip and redirects with the connection id', async () => {
    const { handler, calls, biscuit } = rig({ afterConnect: AFTER })
    const started = await start(handler)
    const done = await callback(
      handler,
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
    )
    expect(done.status).toBe(303)
    const location = new URL(done.headers.get('location') as string)
    expect(location.origin + location.pathname).toBe('http://app.test/settings/connections')
    expect(location.searchParams.get('connector')).toBe('acme')
    expect(location.searchParams.get('error')).toBeNull()
    const id = location.searchParams.get('connection') as string
    const connection = await biscuit.connections.get(alice, id)
    expect(connection).toMatchObject({
      tenant: 'org-a',
      userId: 'alice',
      kind: 'user',
      account: 'octo',
    })
    // The cookie is gone after the flow.
    expect(done.headers.getSetCookie()[0]).toMatch(/^biscuit-oauth-acme=; Max-Age=0/)
    // The exchange got the secret. The browser did not.
    const exchange = calls.find(item => item.url.pathname === '/oauth/token')
    expect((exchange?.body as Record<string, string>).client_secret).toBe(CLIENT_SECRET)
    expect((exchange?.body as Record<string, string>).redirect_uri).toBe(
      'http://app.test/biscuit/connections/acme/callback',
    )

    const listed = await call(handler, 'GET', `/connections/${id}`, { as: alice })
    expect(listed.body.connection.status).toBe('backfill')
  })

  it('carries the settings of one connection through the round trip', async () => {
    const { handler, biscuit } = rig({
      afterConnect: AFTER,
      canSetConnectionSettings: (_caller, _connector, settings) =>
        settings.baseUrl === 'https://eu.acme.test',
    })
    const started = await start(handler, alice, { settings: { baseUrl: 'https://eu.acme.test' } })
    expect(started.status).toBe(200)
    const done = await callback(
      handler,
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
    )
    const id = new URL(done.headers.get('location') as string).searchParams.get('connection')
    const connection = await biscuit.connections.get(alice, id as string)
    expect(connection.meta).toMatchObject({ baseUrl: 'https://eu.acme.test' })
    const bad = await start(handler, alice, { settings: 'https://eu.acme.test' })
    expect(bad.status).toBe(400)
    expect(bad.body.code).toBe('INVALID_INPUT')
  })

  it('works across two handler instances: no state in the process (NFR-5)', async () => {
    const { handlerWith } = rig({ afterConnect: AFTER })
    const started = await start(handlerWith({}))
    const done = await callback(
      handlerWith({}),
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
    )
    expect(new URL(done.headers.get('location') as string).searchParams.get('connection')).toMatch(
      /.+/,
    )
  })

  it('refuses a callback with no cookie: another browser', async () => {
    const { handler, calls, biscuit } = rig({ afterConnect: AFTER })
    const started = await start(handler)
    const done = await callback(handler, { code: 'code-1', state: stateOf(started) })
    expect(done.status).toBe(303)
    const location = new URL(done.headers.get('location') as string)
    expect(location.searchParams.get('error')).toBe('session_mismatch')
    expect(location.searchParams.get('connection')).toBeNull()
    expect(calls.some(item => item.url.pathname === '/oauth/token')).toBe(false)
    expect(await biscuit.connections.list(alice)).toEqual([])

    // The right browser can still finish: the refused attempt did not use up the state.
    const retry = await callback(
      handler,
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
    )
    expect(new URL(retry.headers.get('location') as string).searchParams.get('error')).toBeNull()
  })

  it('refuses a cookie of another flow, a changed cookie and a cookie of another connector', async () => {
    const { handler, calls, biscuit } = rig({
      afterConnect: AFTER,
      canManageConnections: () => true,
    })
    const victim = await start(handler, alice)
    const attacker = await start(handler, { tenant: 'org-b', userId: 'mallory' })
    const errorOf = (out: Checked) =>
      new URL(out.headers.get('location') as string).searchParams.get('error')

    // The attacker sends their own state to the browser of the victim.
    const swapped = await callback(
      handler,
      { code: 'code-1', state: stateOf(attacker) },
      cookieOf(victim.headers),
    )
    expect(errorOf(swapped)).toBe('session_mismatch')

    const cookie = cookieOf(victim.headers)
    const changed = `${cookie.slice(0, -2)}${cookie.endsWith('AA') ? 'BB' : 'AA'}`
    expect(errorOf(await callback(handler, { code: 'c', state: stateOf(victim) }, changed))).toBe(
      'session_mismatch',
    )

    // A valid cookie value under the name of another connector.
    const renamed = cookie.replace('biscuit-oauth-acme', 'biscuit-oauth-chat')
    const other = await call(
      handler,
      'GET',
      `/connections/chat/callback?${new URLSearchParams({ code: 'c', state: stateOf(victim) })}`,
      { headers: { cookie: renamed } },
    )
    expect(errorOf(other)).toBe('session_mismatch')

    expect(errorOf(await callback(handler, { code: 'c' }, cookie))).toBe('invalid_input')
    expect(calls.some(item => item.url.pathname === '/oauth/token')).toBe(false)
    expect(await biscuit.connections.list(alice)).toEqual([])
  })

  it('refuses when the caller of the callback is not the one who started', async () => {
    const { handler } = rig({ afterConnect: AFTER })
    const started = await start(handler, alice)
    const done = await callback(
      handler,
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
      { 'x-test-caller': 'org-a:carol' },
    )
    expect(new URL(done.headers.get('location') as string).searchParams.get('error')).toBe(
      'session_mismatch',
    )
  })

  it('accepts a state one time', async () => {
    const { handler } = rig({ afterConnect: AFTER })
    const started = await start(handler)
    const query = { code: 'code-1', state: stateOf(started) }
    await callback(handler, query, cookieOf(started.headers))
    const again = await callback(handler, query, cookieOf(started.headers))
    expect(new URL(again.headers.get('location') as string).searchParams.get('error')).toBe(
      'invalid_input',
    )
  })

  it('redirects with a code only when the person says no or the exchange fails', async () => {
    const { handler } = rig(
      { afterConnect: AFTER },
      {
        upstream: item =>
          item.url.pathname === '/oauth/token'
            ? new Response(`bad client ${CLIENT_SECRET}`, { status: 400 })
            : undefined,
      },
    )
    const denied = await start(handler)
    const no = await callback(
      handler,
      { error: 'access_denied', error_description: 'private words', state: stateOf(denied) },
      cookieOf(denied.headers),
    )
    const noUrl = new URL(no.headers.get('location') as string)
    expect(noUrl.searchParams.get('error')).toBe('refused')
    expect([...noUrl.searchParams.keys()].sort()).toEqual(['connector', 'error'])

    const failing = await start(handler)
    const failed = await callback(
      handler,
      { code: 'code-1', state: stateOf(failing) },
      cookieOf(failing.headers),
    )
    const failedUrl = new URL(failed.headers.get('location') as string)
    expect(failedUrl.searchParams.get('error')).toBe('upstream')
    expect([...failedUrl.searchParams.keys()].sort()).toEqual(['connector', 'error'])
  })

  it('answers JSON with no afterConnect', async () => {
    const { handler } = rig()
    const started = await start(handler)
    const done = await callback(
      handler,
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
    )
    expect(done.status).toBe(200)
    expect(done.body.connection).toMatchObject({ connector: 'acme', account: 'octo' })

    const other = await start(handler)
    const refused = await callback(handler, { code: 'code-1', state: stateOf(other) })
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe('SESSION_MISMATCH')
    expect((await callback(handler, {})).status).toBe(400)
    const unknown = await call(handler, 'GET', '/connections/nope/callback?state=x')
    expect(unknown.status).toBe(404)
  })

  it('calls an afterConnect function', async () => {
    const results: ConnectResult[] = []
    const { handler } = rig({
      afterConnect: result => {
        results.push(result)
        return result.error === undefined ? `/done/${result.connectionId}` : '/failed'
      },
    })
    const started = await start(handler)
    const done = await callback(
      handler,
      { code: 'code-1', state: stateOf(started) },
      cookieOf(started.headers),
    )
    expect(done.headers.get('location')).toBe(`http://app.test/done/${results[0]?.connectionId}`)
    const bad = await callback(handler, { code: 'code-1', state: 'x.y' })
    expect(bad.headers.get('location')).toBe('http://app.test/failed')
    expect(results[1]).toEqual({ connector: 'acme', error: 'session_mismatch' })
  })

  it('uses the session hooks of the host app', async () => {
    const sessions = new Map<string, string>()
    const { handler } = rig({
      afterConnect: AFTER,
      sessionSecret: undefined,
      session: {
        save(request, { connector, state }) {
          sessions.set(`${request.headers.get('x-session')}:${connector}`, state)
        },
        load: (request, connector) =>
          sessions.get(`${request.headers.get('x-session')}:${connector}`),
        clear(request, connector) {
          sessions.delete(`${request.headers.get('x-session')}:${connector}`)
        },
      },
    })
    const started = await call(handler, 'POST', '/connections/acme/start', {
      as: alice,
      headers: { 'x-session': 's1' },
    })
    expect(started.headers.getSetCookie()).toEqual([])
    const query = { code: 'code-1', state: stateOf(started) }
    const wrong = await callback(handler, query, undefined, { 'x-session': 's2' })
    expect(new URL(wrong.headers.get('location') as string).searchParams.get('error')).toBe(
      'session_mismatch',
    )
    const right = await callback(handler, query, undefined, { 'x-session': 's1' })
    expect(new URL(right.headers.get('location') as string).searchParams.get('connection')).toMatch(
      /.+/,
    )
    expect(sessions.size).toBe(0)
  })

  it('fails closed with no session secret and no hooks', async () => {
    const { handler, errors } = rig({ sessionSecret: undefined })
    const started = await start(handler)
    expect(started.status).toBe(500)
    expect(started.body.code).toBe('CONFIG')
    expect(started.body.detail).toBe('The server could not handle the request.')
    expect(errors).toHaveLength(1)
    expect((await callback(handler, { state: 'x' })).status).toBe(500)
  })

  it('starts an install flow for a caller who can manage it', async () => {
    const { handler } = rig({ afterConnect: AFTER, canManageConnections: isAdmin })
    expect((await start(handler, alice, { kind: 'install' })).status).toBe(403)
    const started = await start(handler, adminA, { kind: 'install' })
    expect(started.body.url).toMatch(/^https:\/\/acme\.test\/apps\/biscuit\/install\?state=/)
    const done = await callback(
      handler,
      { installation_id: '5', state: stateOf(started) },
      cookieOf(started.headers),
    )
    const id = new URL(done.headers.get('location') as string).searchParams.get('connection')
    const got = await call(handler, 'GET', `/connections/${id}`, { as: adminA })
    expect(got.body.connection).toMatchObject({ kind: 'install', account: 'team-5' })
    expect((await call(handler, 'GET', `/connections/${id}`, { as: bob })).status).toBe(404)
  })

  it('refuses a start that has no flow', async () => {
    const { handler } = rig()
    expect((await start(handler, alice, { kind: 'bot' })).status).toBe(400)
    const noFlow = await call(handler, 'POST', '/connections/chat/start', { as: alice })
    expect(noFlow.status).toBe(400)
    const unknown = await call(handler, 'POST', '/connections/nope/start', { as: alice })
    expect(unknown.status).toBe(404)
    const noUser = await call(handler, 'POST', '/connections/acme/start', {
      as: { tenant: 'org-a' },
    })
    expect(noUser.status).toBe(403)
  })
})
