import { describe, expect, it } from 'vitest'
import { sign } from './fake.js'
import { alice, call, rig } from './helpers.js'

const APP = 'https://app.example.com'
const run = { as: alice, body: { input: {} } }

describe('CSRF: the origin of a write', () => {
  it('refuses a write from an origin that is not in the list', async () => {
    const { handler, connect } = rig({ cors: { origins: [APP] } })
    await connect(alice)
    const evil = await call(handler, 'POST', '/actions/acme.echo/run', {
      ...run,
      headers: { origin: 'https://evil.example', cookie: 'session=1' },
    })
    expect(evil.status).toBe(403)
    expect(evil.body.code).toBe('CSRF')
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()

    const sandboxed = await call(handler, 'POST', '/actions/acme.echo/run', {
      ...run,
      headers: { origin: 'null' },
    })
    expect(sandboxed.status).toBe(403)

    const removed = await call(handler, 'DELETE', '/connections/x', {
      as: alice,
      headers: { origin: 'https://evil.example' },
    })
    expect(removed.status).toBe(403)
    expect(removed.body.code).toBe('CSRF')
  })

  it('checks the origin before it asks who the caller is', async () => {
    let asked = 0
    const { handler } = rig({
      authenticate: () => {
        asked += 1
        return alice
      },
    })
    await call(handler, 'POST', '/actions/acme.echo/run', {
      body: {},
      headers: { origin: 'https://evil.example' },
    })
    expect(asked).toBe(0)
  })

  it('accepts the listed origin, the public URL and no origin', async () => {
    const { handler, connect } = rig({ cors: { origins: [APP] } })
    await connect(alice)
    for (const origin of [APP, 'http://app.test', undefined]) {
      const out = await call(handler, 'POST', '/actions/acme.echo/run', {
        ...run,
        headers: origin === undefined ? {} : { origin },
      })
      expect(out.status, String(origin)).toBe(200)
    }
  })

  it('does not trust the Host header as the origin', async () => {
    const { handler, connect } = rig()
    await connect(alice)
    const url = 'http://rebound.example:8080/biscuit/actions/acme.echo/run'
    const out = await call(handler, 'POST', url, {
      ...run,
      headers: { origin: 'http://rebound.example:8080' },
    })
    expect(out.status).toBe(403)
  })

  it('refuses a cross-site write of a browser that sends no Origin', async () => {
    const { handler, connect } = rig()
    await connect(alice)
    const out = await call(handler, 'POST', '/actions/acme.echo/run', {
      ...run,
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    expect(out.status).toBe(403)
    expect(out.body.code).toBe('CSRF')
  })

  it('does not apply the origin check to a webhook', async () => {
    const { handler } = rig()
    const raw = '{"type":"ping"}'
    const out = await call(handler, 'POST', '/webhooks/acme', {
      raw,
      headers: { origin: 'https://evil.example', 'x-acme-signature': sign(raw) },
    })
    expect(out.status).toBe(200)
  })
})

describe('CORS', () => {
  it('answers a preflight of a listed origin', async () => {
    const { handler } = rig({ cors: { origins: [APP], maxAge: 60 } })
    const out = await call(handler, 'OPTIONS', '/actions/acme.echo/run', {
      headers: { origin: APP, 'access-control-request-method': 'POST' },
    })
    expect(out.status).toBe(204)
    expect(out.headers.get('access-control-allow-origin')).toBe(APP)
    expect(out.headers.get('access-control-allow-credentials')).toBe('true')
    expect(out.headers.get('access-control-allow-methods')).toContain('POST')
    expect(out.headers.get('access-control-allow-headers')).toBe('authorization, content-type')
    expect(out.headers.get('access-control-max-age')).toBe('60')
    expect(out.headers.get('vary')).toBe('Origin')
    expect(out.headers.get('allow')).toBe('POST, OPTIONS')
  })

  it('gives no CORS headers to another origin', async () => {
    const { handler } = rig({ cors: { origins: [APP] } })
    const preflight = await call(handler, 'OPTIONS', '/actions/acme.echo/run', {
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    })
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
    const read = await call(handler, 'GET', '/connectors', {
      as: alice,
      headers: { origin: 'https://evil.example' },
    })
    // The read runs, and the browser of the other site cannot read the answer.
    expect(read.status).toBe(200)
    expect(read.headers.get('access-control-allow-origin')).toBeNull()
    expect((await call(handler, 'OPTIONS', '/nope')).status).toBe(404)
  })

  it('adds the headers to answers and to problems of a listed origin', async () => {
    const { handler } = rig({ cors: { origins: [APP], credentials: false } })
    const ok = await call(handler, 'GET', '/connectors', { as: alice, headers: { origin: APP } })
    expect(ok.headers.get('access-control-allow-origin')).toBe(APP)
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull()
    const problem = await call(handler, 'GET', '/connectors', { headers: { origin: APP } })
    expect(problem.status).toBe(401)
    expect(problem.headers.get('access-control-allow-origin')).toBe(APP)
  })
})
