// NFR-1: no token in a response or a log. `check` in helpers.ts scans each response of each
// test file. This file proves that the scan works, and runs each route with the tokens in play.
import { afterAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../src/index.js'
import { issueRecord, sign } from './fake.js'
import {
  ACCESS_TOKEN,
  adminA,
  alice,
  API,
  call,
  check,
  CLIENT_SECRET,
  cookieOf,
  findSecret,
  isAdmin,
  PASTED_TOKEN,
  REFRESH_TOKEN,
  rig,
  scanned,
  SECRETS,
} from './helpers.js'

const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(name =>
  vi.spyOn(console, name),
)
const stdout = vi.spyOn(process.stdout, 'write')
const stderr = vi.spyOn(process.stderr, 'write')

afterAll(() => {
  for (const spy of [...consoleSpies, stdout, stderr]) {
    for (const args of spy.mock.calls)
      expect(findSecret(args.map(String).join(' '))).toBeUndefined()
  }
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
})

describe('the scan', () => {
  it('fails for a secret in a body or in a header', async () => {
    for (const secret of SECRETS) {
      await expect(
        check('GET', `${API}/health`, new Response(JSON.stringify({ status: 'ok', x: secret }))),
      ).rejects.toThrow('the response holds a secret')
      await expect(
        check('GET', `${API}/health`, new Response('{}', { headers: { 'x-debug': secret } })),
      ).rejects.toThrow('the response holds a secret')
    }
  })

  it('does not put the secret in its own error message', async () => {
    const error = await check('GET', `${API}/health`, new Response(ACCESS_TOKEN)).catch(
      (caught: Error) => caught,
    )
    expect(findSecret((error as Error).message)).toBeUndefined()
  })
})

describe('each route, with the tokens in play', () => {
  it('answers each route with no secret, also when the service repeats a token', async () => {
    const used = new Set<string>()
    const before = scanned.count
    // The fake service puts the tokens that it got in each error body.
    const made = rig(
      { afterConnect: '/done', canApprove: isAdmin, canManageConnections: () => true },
      {
        upstream: item => {
          const echo = `${item.headers.get('authorization')} ${item.text ?? ''} ${REFRESH_TOKEN}`
          if (item.url.pathname === '/v1/issues/leak') return new Response(echo, { status: 418 })
          if (item.url.pathname === '/v1/messages') {
            return new Response(JSON.stringify({ error: echo }), {
              status: 403,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (item.url.pathname === '/oauth/token' && item.text?.includes('code=leak')) {
            return new Response(`bad ${CLIENT_SECRET} ${echo}`, { status: 400 })
          }
          return undefined
        },
      },
    )
    const go = async (
      ...args: Parameters<typeof call> extends [unknown, ...infer R] ? R : never
    ) => {
      const [method, path] = args
      const out = await call(made.handler, ...args)
      const route = routes.find(
        item =>
          item.method === method &&
          new RegExp(`^${item.path.replaceAll(/\{[^}]+\}/g, '[^/]+')}$`).test(
            path.split('?')[0] as string,
          ),
      )
      if (route) used.add(route.id)
      return out
    }

    await go('GET', '/health')
    await go('GET', '/openapi.json')

    // OAuth: the good flow, and an exchange that fails with the secrets in the body.
    const begin = await go('POST', '/connections/acme/start', { as: alice, body: {} })
    const state = new URL(begin.body.url).searchParams.get('state') as string
    const done = await go('GET', `/connections/acme/callback?code=ok&state=${state}`, {
      headers: { cookie: cookieOf(begin.headers) },
    })
    const id = new URL(done.headers.get('location') as string).searchParams.get('connection')
    expect(id).toMatch(/.+/)
    const again = await go('POST', '/connections/acme/start', { as: adminA, body: {} })
    const leak = await go(
      'GET',
      `/connections/acme/callback?code=leak&state=${new URL(again.body.url).searchParams.get('state')}`,
      { headers: { cookie: cookieOf(again.headers) } },
    )
    expect(leak.headers.get('location')).toBe('http://app.test/done?connector=acme&error=upstream')
    const json = rig({}, { upstream: () => new Response(`bad ${CLIENT_SECRET}`, { status: 400 }) })
    const jsonBegin = await call(json.handler, 'POST', '/connections/acme/start', { as: alice })
    const jsonLeak = await call(
      json.handler,
      'GET',
      `/connections/acme/callback?code=leak&state=${new URL(jsonBegin.body.url).searchParams.get('state')}`,
      { headers: { cookie: cookieOf(jsonBegin.headers) } },
    )
    expect(jsonLeak.status).toBe(502)

    const install = await go('POST', '/connections/acme/token', {
      as: adminA,
      body: { token: PASTED_TOKEN },
    })
    expect(install.status).toBe(201)
    await go('GET', '/connections', { as: alice })
    await go('GET', `/connections/${id}`, { as: alice })
    await go('GET', '/connectors', { as: alice })
    await go('GET', '/actions', { as: alice })
    await go('GET', '/actions/acme.echo', { as: alice })

    // Actions: one that works, one where the service repeats the token.
    const ok = await go('POST', '/actions/acme.issues.get/run', {
      as: alice,
      body: { input: { id: '1' }, connectionId: id },
    })
    expect(ok.status).toBe(200)
    const failed = await go('POST', '/actions/acme.issues.get/run', {
      as: alice,
      body: { input: { id: 'leak' }, connectionId: id },
    })
    expect(failed.status).toBe(502)

    // An approved action that fails: the error text of the approval is clean too.
    const pending = await go('POST', '/actions/acme.messages.post/run', {
      as: alice,
      body: { input: { channel: 'C1', text: 'Hi' }, connectionId: id },
    })
    const approval = pending.body.approval.id as string
    await go('GET', '/approvals', { as: adminA })
    await go('GET', `/approvals/${approval}`, { as: alice })
    const decided = await go('POST', `/approvals/${approval}/approve`, { as: adminA })
    expect(decided.body.approval.state).toBe('failed')
    expect(decided.body.approval.error).toMatch(/.+/)
    const second = await go('POST', '/actions/acme.messages.post/run', {
      as: alice,
      body: { input: { channel: 'C1', text: 'Hi' }, connectionId: id },
    })
    await go('POST', `/approvals/${second.body.approval.id}/reject`, { as: adminA, body: {} })

    const connection = await made.biscuit.connections.get(alice, id as string)
    await made.biscuit.apply(connection, [{ op: 'upsert', record: issueRecord('1') }])
    await go('POST', '/query', { as: alice, body: {} })
    await go('GET', '/records/acme/issue/1', { as: alice })
    await go('GET', '/records/acme/issue/1/links', { as: alice })

    const raw = '{"account":"octo","changes":[]}'
    await go('POST', '/webhooks/acme', { raw, headers: { 'x-acme-signature': sign(raw) } })
    await go('POST', '/webhooks/acme', { raw, headers: { 'x-acme-signature': 'sha256=bad' } })
    await go('DELETE', `/connections/${install.body.connection.id}`, { as: adminA })

    expect([...used].sort()).toEqual(routes.map(route => route.id).sort())
    expect(scanned.count - before).toBeGreaterThan(25)
    // The tokens were there to find: the store holds them.
    expect(await made.biscuit.connections.credentials(connection)).toMatchObject({
      accessToken: ACCESS_TOKEN,
    })
    // The error hook got nothing that it must not log by default.
    expect(made.errors).toEqual([])
  })
})
