// Each adapter gets real HTTP requests on a local port.
import { createServer, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import express from 'express'
// @ts-expect-error -- Express 4 under an alias: it has no types of its own here.
import express4 from 'express4'
import Fastify from 'fastify'
import { Hono } from 'hono'
import { afterAll, describe, expect, it } from 'vitest'
import { expressMiddleware, type ExpressLikeMiddleware } from '../src/express.js'
import { fastifyPlugin } from '../src/fastify.js'
import { honoApp, honoHandler } from '../src/hono.js'
import type { BiscuitHandler } from '../src/index.js'
import { listen, nodeListener } from '../src/node.js'
import { issueRecord, sign } from './fake.js'
import {
  alice,
  check,
  cookieOf,
  requestInit,
  rig,
  scanned,
  type CallOptions,
  type Rig,
} from './helpers.js'

interface Running {
  readonly url: string
  close(): Promise<void> | void
}

type Start = (handler: BiscuitHandler) => Promise<Running>

const closers: (() => Promise<void> | void)[] = []
afterAll(async () => {
  for (const close of closers) await close()
  expect(scanned.count).toBeGreaterThan(60)
})

function listening(server: Server): Promise<Running> {
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => {
          server.closeAllConnections()
          server.close()
        },
      })
    })
  })
}

async function http(running: Running, method: string, path: string, options: CallOptions = {}) {
  const url = `${running.url}${path}`
  return check(method, url, await fetch(url, requestInit(method, options)))
}

// The bytes differ from JSON.stringify(JSON.parse(body)).
function oddBody(): string {
  const record = issueRecord('5', { title: 'From a webhook' })
  return `{ "account" : "octo",  "caf\\u00e9": 1.0e2,\n "changes":[ {"op":"upsert", "record": ${JSON.stringify(record)} } ] }\n`
}

async function started(start: Start, made: Rig = rig({ afterConnect: '/done' })) {
  await made.connect(alice)
  const running = await start(made.handler)
  closers.push(() => running.close())
  return { ...made, running }
}

/** The checks that each adapter must pass. */
function adapterSuite(name: string, start: Start): void {
  describe(name, () => {
    it('serves JSON routes, problems and the status', async () => {
      const { running } = await started(start)
      const health = await http(running, 'GET', '/biscuit/health')
      expect(health.status).toBe(200)
      expect(health.body).toEqual({ status: 'ok' })
      expect(health.headers.get('content-type')).toContain('application/json')

      const anonymous = await http(running, 'GET', '/biscuit/connectors')
      expect(anonymous.status).toBe(401)
      expect(anonymous.headers.get('content-type')).toContain('application/problem+json')

      const list = await http(running, 'GET', '/biscuit/actions?limit=2&risk=read', { as: alice })
      expect(list.body.actions).toHaveLength(2)

      const run = await http(running, 'POST', '/biscuit/actions/acme.echo/run', {
        as: alice,
        body: { input: { text: 'héllo ✓' } },
      })
      expect(run.status).toBe(200)
      expect(run.body.output).toMatchObject({ input: { text: 'héllo ✓' }, tenant: 'org-a' })

      const pending = await http(running, 'POST', '/biscuit/actions/acme.messages.post/run', {
        as: alice,
        body: { input: { channel: 'C1', text: 'Hi' } },
      })
      expect(pending.status).toBe(202)

      const noBody = await http(running, 'POST', '/biscuit/connections/chat/start', { as: alice })
      expect(noBody.status).toBe(400)
      expect((await http(running, 'PUT', '/biscuit/health')).status).toBe(405)
      expect((await http(running, 'GET', '/biscuit/nope')).status).toBe(404)
    })

    it('passes the exact bytes of a webhook', async () => {
      const { running, biscuit } = await started(start)
      const raw = oddBody()
      const bad = await http(running, 'POST', '/biscuit/webhooks/acme', {
        raw,
        headers: { 'content-type': 'application/json', 'x-acme-signature': sign(`${raw} `) },
      })
      expect(bad.status).toBe(401)
      const good = await http(running, 'POST', '/biscuit/webhooks/acme?x=1', {
        raw,
        headers: {
          'content-type': 'application/json',
          'x-acme-signature': sign(raw),
          'x-acme-delivery': 'd-1',
        },
      })
      expect(good.status).toBe(200)
      expect(good.text).toBe('OK')
      const record = await biscuit.get({ connector: 'acme', type: 'issue', id: '5' }, alice)
      expect(record?.title).toBe('From a webhook')
      const again = await http(running, 'POST', '/biscuit/webhooks/acme', {
        raw,
        headers: {
          'content-type': 'application/json',
          'x-acme-signature': sign(raw),
          'x-acme-delivery': 'd-1',
        },
      })
      expect(again.text).toBe('Duplicate delivery')
    })

    it('carries the cookie of the OAuth flow, the redirect and a 204', async () => {
      const { running } = await started(start)
      const begin = await http(running, 'POST', '/biscuit/connections/acme/start', {
        as: alice,
        body: {},
      })
      expect(begin.status).toBe(200)
      const cookie = cookieOf(begin.headers)
      expect(cookie).toMatch(/^biscuit-oauth-acme=/)
      const state = new URL(begin.body.url).searchParams.get('state') as string
      const query = new URLSearchParams({ code: 'code-1', state })

      const stranger = await http(running, 'GET', `/biscuit/connections/acme/callback?${query}`)
      expect(stranger.status).toBe(303)
      expect(stranger.headers.get('location')).toBe(
        'http://app.test/done?connector=acme&error=session_mismatch',
      )

      const done = await http(running, 'GET', `/biscuit/connections/acme/callback?${query}`, {
        headers: { cookie },
      })
      expect(done.status).toBe(303)
      const location = new URL(done.headers.get('location') as string)
      const id = location.searchParams.get('connection') as string
      expect(id).toMatch(/.+/)
      expect(done.headers.getSetCookie()[0]).toContain('Max-Age=0')

      const removed = await http(running, 'DELETE', `/biscuit/connections/${id}`, { as: alice })
      expect(removed.status).toBe(204)
      expect(removed.text).toBe('')
    })

    it('refuses a write of another origin', async () => {
      const { running } = await started(start)
      const out = await http(running, 'POST', '/biscuit/actions/acme.echo/run', {
        as: alice,
        body: {},
        headers: { origin: 'https://evil.example' },
      })
      expect(out.status).toBe(403)
      expect(out.body.code).toBe('CSRF')
    })
  })
}

adapterSuite('node: nodeListener', async handler => listening(createServer(nodeListener(handler))))

adapterSuite('node: listen()', async handler => listen(handler))

describe('node: limits', () => {
  it('answers 413 for a body over the limit, and 400 for a bad Host', async () => {
    const made = rig({ maxBodyBytes: 1000 })
    const running = await listen(made.handler)
    closers.push(() => running.close())
    expect(running.url).toBe(`http://127.0.0.1:${running.port}`)
    const large = await http(running, 'POST', '/biscuit/actions/acme.echo/run', {
      as: alice,
      body: { input: { text: 'x'.repeat(100_000) } },
    })
    expect(large.status).toBe(413)
    expect(large.body.code).toBe('PAYLOAD_TOO_LARGE')

    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect(running.port, '127.0.0.1', () => {
        socket.write('GET /biscuit/health HTTP/1.1\r\nHost: a b<>\r\nConnection: close\r\n\r\n')
      })
      let text = ''
      socket.on('data', chunk => (text += String(chunk)))
      socket.on('end', () => resolve(text))
      socket.on('error', reject)
    })
    expect(answer).toMatch(/^HTTP\/1\.1 400 /)
  })
})

const expressApps: [string, (handler: BiscuitHandler) => ExpressLikeMiddleware | unknown][] = [
  [
    'express 5: before the body parsers',
    handler => express().use(expressMiddleware(handler)).use(express.json()),
  ],
  [
    'express 5: mounted at the base path',
    handler => express().use('/biscuit', expressMiddleware(handler)),
  ],
  [
    'express 5: after express.json() with a verify hook that keeps the bytes',
    handler =>
      express()
        .use(
          express.json({
            verify: (request, _response, buffer) => {
              ;(request as { rawBody?: Buffer }).rawBody = buffer
            },
          }),
        )
        .use(expressMiddleware(handler)),
  ],
  [
    'express 5: after express.raw()',
    handler =>
      express()
        .use(express.raw({ type: '*/*' }))
        .use(expressMiddleware(handler)),
  ],
  [
    'express 4: before the body parsers',
    handler => express4().use(expressMiddleware(handler)).use(express4.json()),
  ],
  [
    'express 4: after express.raw()',
    handler =>
      express4()
        .use(express4.raw({ type: '*/*' }))
        .use(expressMiddleware(handler)),
  ],
]

for (const [name, build] of expressApps) {
  adapterSuite(name, async handler => listening(createServer(build(handler) as never)))
}

adapterSuite('connect style: a plain (req, res, next) function', async handler => {
  const middleware = expressMiddleware(handler)
  return listening(
    createServer((request, response) => {
      middleware(request, response, () => {
        response.statusCode = 404
        response.end('next')
      })
    }),
  )
})

describe.each([
  ['express 5', express],
  ['express 4', express4 as typeof express],
])('%s: after express.json()', (_name, make) => {
  async function app() {
    const made = rig({ afterConnect: '/done' })
    await made.connect(alice)
    const server = make()
      .use(make.json())
      .use(expressMiddleware(made.handler))
      .use((_request, response) => {
        response.status(404).send('the app')
      })
    const running = await listening(createServer(server))
    closers.push(() => running.close())
    return { ...made, running }
  }

  it('still serves the JSON routes from the parsed body', async () => {
    const { running } = await app()
    const run = await http(running, 'POST', '/biscuit/actions/acme.echo/run', {
      as: alice,
      body: { input: { a: [1, 2] } },
    })
    expect(run.status).toBe(200)
    expect(run.body.output.input).toEqual({ a: [1, 2] })
    const empty = await http(running, 'POST', '/biscuit/connections/acme/start', { as: alice })
    expect(empty.status).toBe(200)
    const removed = await http(running, 'DELETE', '/biscuit/connections/none', { as: alice })
    expect(removed.status).toBe(404)
  })

  it('refuses the webhook: it does not build the bytes again from parsed JSON', async () => {
    const { running, biscuit } = await app()
    const raw = oddBody()
    const out = await http(running, 'POST', '/biscuit/webhooks/acme', {
      raw,
      headers: { 'content-type': 'application/json', 'x-acme-signature': sign(raw) },
    })
    expect(out.status).toBe(500)
    expect(out.body.code).toBe('CONFIG')
    expect(out.body.detail).toContain('Mount Biscuit before express.json()')
    expect(await biscuit.get({ connector: 'acme', type: 'issue', id: '5' }, alice)).toBeUndefined()
    // A webhook with a content type that express.json() does not read still works.
    const text = await http(running, 'POST', '/biscuit/webhooks/acme', {
      raw,
      headers: { 'content-type': 'text/plain', 'x-acme-signature': sign(raw) },
    })
    expect(text.status).toBe(200)
  })

  it('lets the app answer a path outside the base path', async () => {
    const { running } = await app()
    const out = await fetch(`${running.url}/other`)
    expect(out.status).toBe(404)
    expect(await out.text()).toBe('the app')
  })
})

adapterSuite('hono: app.route(basePath, honoApp(handler))', async handler => {
  const app = new Hono().get('/other', context => context.text('the app'))
  app.route(handler.basePath, honoApp(handler))
  return new Promise<Running>(resolve => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, info => {
      resolve({ url: `http://127.0.0.1:${info.port}`, close: () => void server.close() })
    })
  })
})

adapterSuite('hono: app.all(path, honoHandler(handler))', async handler => {
  const app = new Hono()
  app.all('/biscuit/*', honoHandler(handler))
  return new Promise<Running>(resolve => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, info => {
      resolve({ url: `http://127.0.0.1:${info.port}`, close: () => void server.close() })
    })
  })
})

describe('hono: with no network', () => {
  it('answers through app.request, and leaves other routes to the app', async () => {
    const made = rig()
    const app = new Hono().get('/other', context => context.text('the app'))
    app.route(made.handler.basePath, honoApp(made.handler))
    const health = await app.request('http://app.test/biscuit/health')
    expect(await health.json()).toEqual({ status: 'ok' })
    expect(await (await app.request('http://app.test/other')).text()).toBe('the app')
  })
})

async function fastifyApp(handler: BiscuitHandler): Promise<Running> {
  const app = Fastify()
  app.post('/other', async request => ({ parsed: request.body }))
  await app.register(fastifyPlugin(handler))
  const url = await app.listen({ port: 0, host: '127.0.0.1' })
  return { url, close: () => app.close() }
}

adapterSuite('fastify: register(fastifyPlugin(handler))', fastifyApp)

describe('fastify: scope', () => {
  it('keeps the JSON parser of the rest of the app', async () => {
    const made = rig()
    const running = await fastifyApp(made.handler)
    closers.push(() => running.close())
    const out = await fetch(`${running.url}/other`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
    })
    expect(await out.json()).toEqual({ parsed: { a: 1 } })
  })

  it('answers 413 over the body limit of the handler', async () => {
    const made = rig({ maxBodyBytes: 1000 })
    const running = await fastifyApp(made.handler)
    closers.push(() => running.close())
    const out = await fetch(`${running.url}/biscuit/actions/acme.echo/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-caller': 'org-a:alice' },
      body: JSON.stringify({ input: { text: 'x'.repeat(5000) } }),
    })
    expect(out.status).toBe(413)
  })
})
