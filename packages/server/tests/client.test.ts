import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BiscuitApiError, createClient } from '../src/client.js'
import { matchRoute, routes, type BiscuitHandler } from '../src/index.js'
import { issueRecord, sign } from './fake.js'
import {
  adminA,
  alice,
  API,
  bob,
  callerHeader,
  check,
  isAdmin,
  PASTED_TOKEN,
  rig,
} from './helpers.js'

/** A `fetch` that calls the handler, checks each response and notes the route. */
function wire(handler: BiscuitHandler, used: Set<string> = new Set()) {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const match = matchRoute(method, new URL(url).pathname.slice('/biscuit'.length))
    if (match.kind === 'match') used.add(match.route.id)
    const response = await handler(new Request(url, init))
    const checked = await check(method, url, response.clone())
    expect(checked.status).toBe(response.status)
    return response
  }
  return { fetch: fetchImpl, used }
}

describe('createClient', () => {
  it('has a method for each route', async () => {
    const made = rig({
      canApprove: isAdmin,
      canManageConnections: () => true,
      canSetConnectionSettings: (_caller, _connector, settings) =>
        settings.baseUrl === 'https://eu.acme.test',
    })
    const connection = await made.connect(alice)
    await made.biscuit.apply(connection, [
      { op: 'upsert', record: issueRecord('1') },
      { op: 'upsert', record: issueRecord('2', { text: 'See ACME-1.' }) },
    ])
    const { fetch, used } = wire(made.handler)
    const client = createClient({ baseUrl: `${API}/`, fetch, headers: callerHeader(alice) })
    const admin = createClient({ baseUrl: API, fetch, headers: async () => callerHeader(adminA) })

    expect(await client.health()).toEqual({ status: 'ok' })
    expect((await client.openapi()).openapi).toBe('3.1.0')
    expect((await client.connectors.list()).map(item => item.id)).toEqual(['acme', 'chat'])

    const page = await client.actions.list({ connector: 'acme', limit: 3 })
    expect(page.actions).toHaveLength(3)
    expect(page.cursor).toBe('3')
    const names: string[] = []
    for await (const action of client.actions.all({ limit: 4 })) names.push(action.name)
    expect(names).toHaveLength(11)
    expect((await client.actions.get('acme.echo')).risk).toBe('read')

    const done = await client.actions.run<{ tenant: string }>('acme.echo', { a: 1 })
    expect(done.status === 'done' && done.output?.tenant).toBe('org-a')
    const pending = await client.actions.run(
      'acme.messages.post',
      { channel: 'C1', text: 'Hi' },
      { connectionId: connection.id },
    )
    if (pending.status !== 'pending') throw new Error('expected a pending approval')

    expect((await client.query({ type: 'issue' })).records).toHaveLength(2)
    const ref = { connector: 'acme', type: 'issue', id: '2' }
    expect((await client.records.get(ref))?.title).toBe('Issue 2')
    expect(await client.records.get({ ...ref, id: 'none' })).toBeUndefined()
    expect(await client.records.links(ref)).toHaveLength(1)

    expect(await client.approvals.list({ state: 'pending' })).toHaveLength(1)
    expect((await client.approvals.get(pending.approval.id)).state).toBe('pending')
    await expect(client.approvals.approve(pending.approval.id)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    })
    expect((await admin.approvals.approve(pending.approval.id)).state).toBe('approved')
    const second = await client.actions.run('acme.messages.post', { channel: 'C1', text: 'Two' })
    if (second.status !== 'pending') throw new Error('expected a pending approval')
    expect((await admin.approvals.reject(second.approval.id, 'No.')).error).toBe('No.')

    expect(await client.connections.list({ connector: 'acme' })).toHaveLength(1)
    expect((await client.connections.get(connection.id)).sync).toEqual([])
    const started = await client.connections.start('acme', { kind: 'user' })
    expect(started.url).toContain('https://acme.test/oauth/authorize')
    expect(client.connections.callbackUrl('acme')).toBe(`${API}/connections/acme/callback`)
    const install = await admin.connections.createWithToken('acme', {
      token: PASTED_TOKEN,
      settings: { baseUrl: 'https://eu.acme.test' },
    })
    expect(install.kind).toBe('install')
    expect(install.meta).toMatchObject({ baseUrl: 'https://eu.acme.test' })
    const withSettings = await client.connections.start('acme', {
      kind: 'user',
      settings: { baseUrl: 'https://eu.acme.test' },
    })
    expect(withSettings.url).toContain('https://acme.test/oauth/authorize')
    const [listed] = await client.connectors.list()
    expect(listed?.nativeTypes[0]).toMatchObject({ name: expect.any(String) })
    expect(JSON.stringify(install)).not.toContain(PASTED_TOKEN)
    expect(await admin.connections.remove(install.id)).toBeUndefined()

    const raw = '{ "type": "ping" }'
    const delivered = await client.webhooks.deliver('acme', {
      body: raw,
      headers: { 'x-acme-signature': sign(raw) },
      query: { a: '1' },
    })
    expect(delivered).toEqual({ status: 200, body: 'Ignored' })

    // The browser follows the callback. The client only gives its URL.
    used.add('completeConnection')
    expect([...used].sort()).toEqual(routes.map(route => route.id).sort())
  })

  it('throws BiscuitApiError with the problem', async () => {
    const made = rig()
    const { fetch } = wire(made.handler)
    const anonymous = createClient({ baseUrl: API, fetch })
    const error = await anonymous.connectors.list().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BiscuitApiError)
    expect(error).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' })
    expect((error as BiscuitApiError).problem?.title).toBe('Not authenticated')

    const other = createClient({ baseUrl: API, fetch, headers: callerHeader(bob) })
    await expect(other.actions.get('acme.none.none')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(other.actions.run('acme.issues.create', {})).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_INPUT',
    })
  })

  it('handles an answer that is not a problem, and sends credentials', async () => {
    const inits: RequestInit[] = []
    const client = createClient({
      baseUrl: API,
      credentials: 'include',
      fetch: async (_input, init) => {
        inits.push(init ?? {})
        return new Response('<html>Bad gateway</html>', { status: 502 })
      },
    })
    await expect(client.health()).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' })
    expect(inits[0]?.credentials).toBe('include')
  })

  it('encodes the parts of a path', async () => {
    const urls: string[] = []
    const client = createClient({
      baseUrl: API,
      fetch: async input => {
        urls.push(String(input))
        return new Response(JSON.stringify({ record: {}, links: [] }), { status: 200 })
      },
    })
    await client.records.links({ connector: 'acme', type: 'issue', id: 'a/b c' })
    expect(urls[0]).toBe(`${API}/records/acme/issue/a%2Fb%20c/links`)
  })

  it('is built with no import: it runs in a browser', () => {
    const built = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')
    expect(built).not.toMatch(/^\s*import\s/m)
    expect(built).not.toMatch(/\bfrom\s*["']/)
    expect(built).not.toMatch(/\brequire\(|node:|process\.|Buffer\b/)
  })
})
