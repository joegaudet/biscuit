import { describe, expect, it } from 'vitest'
import {
  createHttpClient,
  type Connection,
  type Credentials,
  type RateLimit,
} from '../src/index.js'
import { acme, BASE, fakeFetch, json, type FakeHandler } from './fake.js'
import { errorOf } from './setup.js'

const connection: Connection = {
  id: 'c1',
  tenant: 't1',
  connector: 'acme',
  kind: 'install',
  account: 'team-1',
  status: 'live',
  scopes: [],
  meta: { host: 'eu.acme.test' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}
const TOKEN = 'token-secret-abc123'

function client(handler: FakeHandler, extra: Partial<Parameters<typeof createHttpClient>[0]> = {}) {
  const { fetch, calls } = fakeFetch(handler)
  const sleeps: number[] = []
  const asked: (boolean | undefined)[] = []
  const http = createHttpClient({
    connector: acme(),
    connection,
    credentials: async options => {
      asked.push(options?.refresh)
      return { accessToken: options?.refresh ? 'token-fresh-xyz789' : TOKEN }
    },
    fetch,
    sleep: async ms => {
      sleeps.push(ms)
    },
    now: () => new Date('2026-12-11T00:00:00.000Z'),
    ...extra,
  })
  return { http, calls, sleeps, asked }
}

describe('createHttpClient', () => {
  it('resolves a relative URL and sends the headers and the Bearer token', async () => {
    const { http, calls } = client(() => json({ ok: true }))
    const response = await http.request({
      url: '/issues/1',
      query: { state: 'open', labels: ['a', 'b'], skip: undefined, n: 2 },
      headers: { 'x-extra': '1' },
    })
    expect(response.status).toBe(200)
    expect(response.data).toEqual({ ok: true })
    const call = calls[0]!
    expect(call.url.toString()).toBe(`${BASE}/issues/1?state=open&labels=a&labels=b&n=2`)
    expect(call.method).toBe('GET')
    expect(call.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(call.headers.get('x-acme-version')).toBe('2')
    expect(call.headers.get('x-extra')).toBe('1')
    expect(call.headers.get('accept')).toBe('application/json')
  })

  it('reads the base URL from the connection when it is a function', async () => {
    const { http, calls } = client(() => json({}), {
      connector: { ...acme(), baseUrl: c => `https://${String(c.meta.host)}/api/` },
    })
    await http.request({ url: 'things' })
    expect(calls[0]!.url.toString()).toBe('https://eu.acme.test/api/things')
  })

  it('uses the authorize function of the connector', async () => {
    const { http, calls } = client(() => json({}), {
      connector: {
        ...acme(),
        authorize: (request, credentials) => {
          request.headers.set('x-api-key', String(credentials.accessToken))
          request.url.searchParams.set('team', 'team-1')
        },
      },
    })
    await http.request({ url: '/x' })
    expect(calls[0]!.headers.get('x-api-key')).toBe(TOKEN)
    expect(calls[0]!.headers.get('authorization')).toBeNull()
    expect(calls[0]!.url.searchParams.get('team')).toBe('team-1')
  })

  it('sends JSON and form bodies', async () => {
    const { http, calls } = client(() => json({}))
    await http.request({ method: 'post', url: '/a', json: { a: [1] } })
    await http.request({ method: 'POST', url: '/b', form: { a: 'x y', b: 2, c: undefined } })
    expect(calls[0]!.headers.get('content-type')).toBe('application/json')
    expect(calls[0]!.text).toBe('{"a":[1]}')
    expect(calls[1]!.headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(calls[1]!.text).toBe('a=x+y&b=2')
  })

  it('parses JSON, text and an empty body', async () => {
    const { http } = client(call => {
      if (call.url.pathname.endsWith('/text'))
        return new Response('hello', { headers: { 'content-type': 'text/plain' } })
      if (call.url.pathname.endsWith('/empty')) return new Response(null, { status: 204 })
      if (call.url.pathname.endsWith('/bin')) {
        return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
      }
      return json([1, 2])
    })
    expect((await http.request({ url: '/json' })).data).toEqual([1, 2])
    expect((await http.request({ url: '/text' })).data).toBe('hello')
    expect((await http.request({ url: '/empty' })).data).toBeUndefined()
    expect((await http.request<ArrayBuffer>({ url: '/bin' })).data.byteLength).toBe(3)
  })

  it('does not send credentials to another origin', async () => {
    const { http, calls, asked } = client(() => json({}))
    await http.request({ url: 'https://evil.test/steal' })
    expect(calls[0]!.headers.get('authorization')).toBeNull()
    expect(asked).toEqual([])
    await http.request({ url: 'https://uploads.acme.test/files', auth: true })
    expect(calls[1]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    await http.request({ url: '/public', auth: false })
    expect(calls[2]!.headers.get('authorization')).toBeNull()
  })

  it('refuses a URL that is not http', async () => {
    const { http, calls } = client(() => json({}))
    const error = await errorOf(http.request({ url: 'file:///etc/passwd' }))
    expect(error.code).toBe('INVALID_INPUT')
    expect((await errorOf(http.request({ url: '//evil.test/x' }))).code).toBe('INVALID_INPUT')
    expect(calls).toHaveLength(0)
  })

  it('retries a 429 after Retry-After and reports the rate limit', async () => {
    let n = 0
    const limits: RateLimit[] = []
    const { http, sleeps, calls } = client(
      () => {
        n += 1
        return n === 1
          ? json({ message: 'slow down' }, { status: 429, headers: { 'retry-after': '7' } })
          : json({ ok: true }, { headers: { 'x-ratelimit-remaining': '41' } })
      },
      { onRateLimit: limit => limits.push(limit) },
    )
    const response = await http.request({ method: 'POST', url: '/messages', json: {} })
    expect(response.data).toEqual({ ok: true })
    expect(sleeps).toEqual([7000])
    expect(calls).toHaveLength(2)
    expect(limits).toEqual([
      { remaining: 0, resetAt: '2026-12-11T00:00:07.000Z' },
      { remaining: 41 },
    ])
  })

  it('waits until the reset time that the connector reads', async () => {
    let n = 0
    const reset = Date.parse('2026-12-11T00:00:05.000Z') / 1000
    const { http, sleeps } = client(() => {
      n += 1
      return n === 1
        ? json(
            {},
            {
              status: 429,
              headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
            },
          )
        : json({ ok: true })
    })
    await http.request({ url: '/x' })
    expect(sleeps).toEqual([5000])
  })

  it('retries a 5xx with backoff, a bounded number of times', async () => {
    const { http, sleeps, calls } = client(() => json({ message: 'down' }, { status: 503 }))
    const error = await errorOf(http.request({ url: '/x' }))
    expect(error.code).toBe('UPSTREAM')
    expect(error.status).toBe(503)
    expect(calls).toHaveLength(4)
    expect(sleeps).toEqual([500, 1000, 2000])
  })

  it('obeys maxRetries', async () => {
    const { http, calls } = client(() => json({}, { status: 500 }), { maxRetries: 1 })
    await errorOf(http.request({ url: '/x' }))
    expect(calls).toHaveLength(2)
  })

  it('does not send a POST again after a 5xx', async () => {
    const { http, calls, sleeps } = client(() => json({}, { status: 502 }))
    const error = await errorOf(
      http.request({ method: 'POST', url: '/messages', json: { text: 'hi' } }),
    )
    expect(error.code).toBe('UPSTREAM')
    expect(calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('throws RATE_LIMITED when the retries are used up', async () => {
    const { http, calls } = client(() => json({ message: 'slow' }, { status: 429 }))
    const error = await errorOf(http.request({ url: '/x' }))
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(429)
    expect(calls).toHaveLength(4)
  })

  it('does not wait for a Retry-After longer than the cap', async () => {
    const { http, calls, sleeps } = client(() =>
      json({}, { status: 429, headers: { 'retry-after': '3600' } }),
    )
    const error = await errorOf(http.request({ url: '/x' }))
    expect(error.code).toBe('RATE_LIMITED')
    expect((error.details as { rateLimit: RateLimit }).rateLimit.resetAt).toBe(
      '2026-12-11T01:00:00.000Z',
    )
    expect(calls).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('asks for new credentials one time after a 401, then retries', async () => {
    const { http, calls, asked } = client(call =>
      call.headers.get('authorization') === 'Bearer token-fresh-xyz789'
        ? json({ ok: true })
        : json({ message: 'expired' }, { status: 401 }),
    )
    expect((await http.request({ url: '/x' })).data).toEqual({ ok: true })
    expect(calls).toHaveLength(2)
    expect(asked).toEqual([undefined, true])
  })

  it('throws NEEDS_REAUTH when the new credentials get a 401 too', async () => {
    const { http, calls, asked } = client(() => json({ message: 'no' }, { status: 401 }))
    const error = await errorOf(http.request({ url: '/x' }))
    expect(error.code).toBe('NEEDS_REAUTH')
    expect(error.status).toBe(401)
    expect(calls).toHaveLength(2)
    expect(asked).toEqual([undefined, true])
  })

  it('gives a safe excerpt of the body, with no token and no query', async () => {
    const long = 'x'.repeat(2000)
    const { http } = client(() => json({ message: `bad token ${TOKEN}`, long }, { status: 422 }))
    const error = await errorOf(http.request({ url: '/x', query: { api_key: 'query-secret-1' } }))
    expect(error.code).toBe('UPSTREAM')
    expect(error.status).toBe(422)
    const details = error.details as { body: string; url: string }
    expect(details.body).toContain('bad token [redacted]')
    expect(details.body.length).toBeLessThanOrEqual(501)
    const all = JSON.stringify({ message: error.message, details })
    expect(all).not.toContain(TOKEN)
    expect(all).not.toContain('query-secret-1')
    expect(error.message).toBe(`GET ${BASE}/x returned 422.`)
  })

  it('turns a network failure into UPSTREAM with no cause', async () => {
    const { http, sleeps } = client(() => {
      throw new TypeError(`fetch failed for ${TOKEN}`)
    })
    const error = await errorOf(http.request({ url: '/x' }))
    expect(error.code).toBe('UPSTREAM')
    expect(error.message).not.toContain(TOKEN)
    expect(error.cause).toBeUndefined()
    expect(sleeps).toHaveLength(3)
  })

  it('passes an abort on', async () => {
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    const { http } = client(() => {
      throw new Error('stop')
    })
    const error = await errorOf(http.request({ url: '/x', signal: controller.signal }))
    expect(error.message).toBe('stop')
  })

  it('keeps the credentials type', () => {
    const credentials: Credentials = { accessToken: 'a' }
    expect(credentials.accessToken).toBe('a')
  })
})
