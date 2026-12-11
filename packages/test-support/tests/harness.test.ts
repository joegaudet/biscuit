import { createHmac } from 'node:crypto'
import { isBiscuitError } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import {
  allowAll,
  askFor,
  FAKE_ACCESS_TOKEN,
  harness,
  refuseAll,
  scriptedPolicy,
  signWebhook,
  webhookRequest,
} from '../src/index.js'
import { ITEMS, routes, WEBHOOK_SECRET, widgets } from './widgets.js'

const secrets = { webhookSecret: WEBHOOK_SECRET }
const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => {
      throw new Error('Expected a rejection.')
    },
    (error: unknown) => error,
  )

describe('harness', () => {
  it('runs an action through the runtime with the fake credentials', async () => {
    const h = await harness(widgets(), { routes, secrets })
    expect(await h.run('widgets.items.get', { id: '2' })).toMatchObject({ title: 'Widget 2' })
    expect(h.service.requests[0]?.headers.get('authorization')).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`)
    expect(h.connection).toMatchObject({
      tenant: 'tenant-1',
      connector: 'widgets',
      kind: 'user',
      userId: 'user-1',
    })
    expect(h.caller).toEqual({ tenant: 'tenant-1', userId: 'user-1' })
    h.verify()
  })

  it('fails verify() for a request with no route', async () => {
    const h = await harness(widgets(), { secrets })
    const error = await errorOf(h.run('widgets.items.get', { id: '2' }))
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect(() => h.verify()).toThrow('No route for GET https://api.widgets.test/v1/items/2')
  })

  it('drives a sync resource to done and applies the pages', async () => {
    const h = await harness(widgets(), { routes, secrets })
    const run = await h.sync('items')
    expect(run.done).toBe(true)
    expect(run.pages).toHaveLength(3)
    expect(run.cursors).toEqual(['cursor-2', 'cursor-4', undefined])
    expect(run.records.map(record => record.id)).toEqual(['1', '2', '3', '4', '5'])
    const page = await h.biscuit.query({ type: 'item' }, h.caller)
    expect(page.records).toHaveLength(5)

    const resumed = await h.sync('items', { cursor: 'cursor-4', apply: false })
    expect(resumed.records.map(record => record.id)).toEqual(['5'])
    await expect(h.sync('nope')).rejects.toThrow('has no sync resource "nope"')
  })

  it('delivers a signed webhook and applies its changes', async () => {
    const h = await harness(widgets(), { routes, secrets, connection: { account: 'acct-1' } })
    const request = webhookRequest('github', {
      secret: WEBHOOK_SECRET,
      body: { action: 'updated', account: 'acct-1', item: ITEMS[2] },
      headers: { 'X-Widgets-Delivery': 'd-9' },
    })
    expect(await h.deliver(request)).toMatchObject({ status: 200, body: 'OK' })
    expect(
      await h.biscuit.get({ connector: 'widgets', type: 'item', id: '3' }, h.caller),
    ).toBeDefined()
    expect(await h.deliver(request)).toMatchObject({ body: 'Duplicate delivery' })
    expect((await h.deliver({ ...request, rawBody: `${request.rawBody} ` })).status).toBe(401)
  })

  it('uses the given policy', async () => {
    const input = { id: '1' }
    const asks = await harness(widgets(), { routes, secrets, policy: askFor() })
    const pending = await asks.runResult('widgets.items.delete', input)
    expect(pending.status).toBe('pending')
    await expect(asks.run('widgets.items.delete', input)).rejects.toThrow('waits for approval')
    expect(await asks.run('widgets.items.create', { title: 'x' })).toMatchObject({ id: '6' })

    const refuses = await harness(widgets(), { routes, secrets, policy: refuseAll() })
    expect(
      isBiscuitError(await errorOf(refuses.run('widgets.items.create', { title: 'x' })), 'REFUSED'),
    ).toBe(true)
    expect(
      isBiscuitError(await errorOf(refuses.biscuit.query({}, refuses.caller)), 'REFUSED'),
    ).toBe(true)

    const none = await harness(widgets(), { routes, secrets, policy: null })
    expect(
      isBiscuitError(await errorOf(none.run('widgets.items.create', { title: 'x' })), 'NO_POLICY'),
    ).toBe(true)

    const scripted = scriptedPolicy([{ decision: 'run' }, { decision: 'ask' }])
    const script = await harness(widgets(), { routes, secrets, policy: scripted })
    expect((await script.runResult('widgets.items.create', { title: 'a' })).status).toBe('done')
    expect((await script.runResult('widgets.items.create', { title: 'b' })).status).toBe('pending')
    expect(
      isBiscuitError(await errorOf(script.run('widgets.items.create', { title: 'c' })), 'REFUSED'),
    ).toBe(true)
    expect(scripted.requests.map(request => request.action.name)).toHaveLength(3)
    expect(allowAll().filterQuery({}, script.caller)).toEqual({})
  })

  it('makes more connections, and none', async () => {
    const h = await harness(widgets(), {
      routes,
      secrets,
      connection: { kind: 'install', account: 'acct-1' },
      connections: [
        {
          connection: { kind: 'install', account: 'acct-2', tenant: 'tenant-2' },
          credentials: { accessToken: 'second-fake-token' },
        },
      ],
    })
    expect(h.connections.map(connection => connection.account)).toEqual(['acct-1', 'acct-2'])
    const empty = await harness(widgets(), { connection: false, secrets })
    expect(() => empty.connection).toThrow('there is no connection')
  })

  it('retries a 429 and a 503 without a wait', async () => {
    const h = await harness(widgets(), { routes, secrets })
    h.service.rateLimited().serverError()
    const started = Date.now()
    expect(await h.run('widgets.items.get', { id: '1' })).toMatchObject({ id: '1' })
    expect(h.service.requests.map(request => request.simulated)).toEqual([429, 503, undefined])
    expect(Date.now() - started).toBeLessThan(400)
  })
})

describe('signWebhook', () => {
  const hmac = (text: string) => createHmac('sha256', 'shh').update(text).digest('hex')
  const body = { a: 1 }
  const raw = JSON.stringify(body)

  it('signs each scheme the way its service does', () => {
    expect(signWebhook('github', { secret: 'shh', body })).toEqual({
      headers: { 'x-hub-signature-256': `sha256=${hmac(raw)}` },
      rawBody: raw,
    })
    const at = new Date('2026-12-11T00:00:00Z')
    expect(signWebhook('slack', { secret: 'shh', body: raw, timestamp: at }).headers).toEqual({
      'x-slack-request-timestamp': '1796947200',
      'x-slack-signature': `v0=${hmac(`v0:1796947200:${raw}`)}`,
    })
    expect(signWebhook('linear', { secret: 'shh', body }).headers).toEqual({
      'linear-signature': hmac(raw),
    })
    expect(signWebhook('notion', { secret: 'shh', body }).headers).toEqual({
      'x-notion-signature': `sha256=${hmac(raw)}`,
    })
    expect(signWebhook('benchdog', { secret: 'shh', body }).headers).toEqual({
      'x-benchdog-signature': `sha256=${hmac(raw)}`,
    })
  })

  it('takes a custom signer and makes a full request', () => {
    const request = webhookRequest(({ rawBody }) => ({ 'X-Sig': String(rawBody.length) }), {
      secret: 'shh',
      body,
      headers: { 'X-Event': 'ping' },
      query: { a: 'b' },
    })
    expect(request).toEqual({
      headers: { 'content-type': 'application/json', 'x-event': 'ping', 'x-sig': '7' },
      rawBody: raw,
      query: { a: 'b' },
    })
  })
})

describe('harness retries', () => {
  it('does not wait before a retry of biscuit.run', async () => {
    const h = await harness(widgets(), { routes, secrets })
    h.service.fail({ status: 503, times: 2 }) // No `Retry-After`: the client backs off.
    const started = Date.now()
    expect(await h.run('widgets.items.get', { id: '2' })).toMatchObject({ title: 'Widget 2' })
    expect(Date.now() - started).toBeLessThan(400)
    expect(h.service.requests).toHaveLength(3)
  })

  it('uses the http options of the test', async () => {
    const waits: number[] = []
    const h = await harness(widgets(), {
      routes,
      secrets,
      http: {
        baseDelayMs: 3,
        sleep: async ms => {
          waits.push(ms)
        },
      },
    })
    h.service.fail({ status: 503, times: 2 })
    await h.run('widgets.items.get', { id: '2' })
    expect(waits).toEqual([3, 6])
  })
})
