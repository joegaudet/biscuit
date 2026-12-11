import { describe, expect, it, vi } from 'vitest'
import { emailRule, type Change, type ChangeListener, type WebhookRequest } from '../src/index.js'
import { issueRecord, json, personRecord, sign } from './fake.js'
import { connect, errorOf, setup } from './setup.js'

let delivery = 0

function request(
  body: object,
  overrides: Partial<WebhookRequest> & { id?: string } = {},
): WebhookRequest {
  const rawBody = JSON.stringify(body)
  delivery += 1
  return {
    headers: {
      'x-acme-signature': sign(rawBody),
      'x-acme-delivery': overrides.id ?? `d-${delivery}`,
      ...overrides.headers,
    },
    rawBody: overrides.rawBody ?? rawBody,
    query: {},
  }
}

const upsert = (id: string, extra = {}): Change => ({
  op: 'upsert',
  record: issueRecord(id, extra),
})
const ref = (id: string) => ({ connector: 'acme', type: 'issue', id })

describe('biscuit.webhook', () => {
  it('answers 401 for a bad signature and applies nothing', async () => {
    const { biscuit, store } = setup()
    await connect(store)
    const listener = vi.fn()
    biscuit.onChange(listener)
    const good = request({ account: 'team-1', changes: [upsert('1')] })
    for (const bad of [
      { ...good, headers: { ...good.headers, 'x-acme-signature': 'sha256=00' } },
      { ...good, headers: { 'x-acme-delivery': 'x' } },
      { ...good, rawBody: good.rawBody.replace('Issue 1', 'Issue 9') },
    ]) {
      expect(await biscuit.webhook('acme', bad)).toEqual({ status: 401, body: 'Invalid signature' })
    }
    expect(await store.getRecord('t1', ref('1'))).toBeUndefined()
    expect(listener).not.toHaveBeenCalled()
    // The bad requests did not use up the delivery id.
    expect((await biscuit.webhook('acme', good)).status).toBe(200)
    expect(await store.getRecord('t1', ref('1'))).toBeDefined()
  })

  it('answers 404 for an unknown connector or one with no webhooks', async () => {
    const { biscuit } = setup()
    expect((await biscuit.webhook('nope', request({}))).status).toBe(404)
    expect((await biscuit.webhook('chat', request({}))).status).toBe(404)
  })

  it('answers 500 and applies nothing when the signing secret is missing', async () => {
    const { biscuit, store } = setup({ secrets: async () => undefined })
    await connect(store)
    const response = await biscuit.webhook(
      'acme',
      request({ account: 'team-1', changes: [upsert('1')] }),
    )
    expect(response.status).toBe(500)
    expect(await store.getRecord('t1', ref('1'))).toBeUndefined()
  })

  it('answers a challenge', async () => {
    const { biscuit } = setup()
    const response = await biscuit.webhook(
      'acme',
      request({ type: 'challenge', challenge: 'abc123' }),
    )
    expect(response).toEqual({ status: 200, body: 'abc123', contentType: 'text/plain' })
  })

  it('applies the changes to each connection of the account, in each tenant', async () => {
    const { biscuit, store } = setup()
    const one = await connect(store)
    const two = await connect(store, { tenant: 't2' })
    await connect(store, { tenant: 't3', account: 'team-other' })
    const events: Parameters<ChangeListener>[0][] = []
    biscuit.onChange(event => {
      events.push(event)
    })
    const response = await biscuit.webhook(
      'acme',
      request({ account: 'team-1', changes: [upsert('1')] }),
    )
    expect(response).toEqual({ status: 200, body: 'OK' })
    expect((await store.getRecord('t1', ref('1')))?.connectionId).toBe(one.id)
    expect((await store.getRecord('t2', ref('1')))?.connectionId).toBe(two.id)
    expect(await store.getRecord('t3', ref('1'))).toBeUndefined()
    expect(events.map(event => event.tenant)).toEqual(['t1', 't2'])
    expect(events[0]!.records[0]).toMatchObject({ id: '1', tenant: 't1', connectionId: one.id })
  })

  it('drops a resend', async () => {
    const { biscuit, store } = setup()
    await connect(store)
    const listener = vi.fn()
    biscuit.onChange(listener)
    const first = request({ account: 'team-1', changes: [upsert('1')] }, { id: 'same' })
    expect((await biscuit.webhook('acme', first)).body).toBe('OK')
    expect(await biscuit.webhook('acme', first)).toEqual({
      status: 200,
      body: 'Duplicate delivery',
    })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('answers 200 with no account or no connection', async () => {
    const { biscuit } = setup()
    expect(await biscuit.webhook('acme', request({ changes: [upsert('1')] }))).toEqual({
      status: 200,
      body: 'Ignored',
    })
    expect(
      (await biscuit.webhook('acme', request({ account: 'nobody', changes: [upsert('1')] }))).body,
    ).toBe('No connection')
  })

  it('answers 500 and lets the service send it again when the changes fail', async () => {
    const { biscuit, store } = setup()
    await connect(store)
    const failing = request({ account: 'team-1', fail: true }, { id: 'retry-me' })
    expect((await biscuit.webhook('acme', failing)).status).toBe(500)
    const again = request({ account: 'team-1', changes: [upsert('1')] }, { id: 'retry-me' })
    expect((await biscuit.webhook('acme', again)).body).toBe('OK')
    expect(await store.getRecord('t1', ref('1'))).toBeDefined()
  })
})

describe('biscuit.apply and onChange', () => {
  it('resolves a refetch through the sync resource', async () => {
    const { biscuit, store, calls } = setup()
    const connection = await connect(store)
    await biscuit.apply(connection, [upsert('gone')])
    const events: Parameters<ChangeListener>[0][] = []
    biscuit.onChange(event => {
      events.push(event)
    })
    await biscuit.apply(connection, [
      { op: 'refetch', ref: ref('7') },
      { op: 'refetch', ref: ref('gone') },
      { op: 'refetch', ref: { connector: 'acme', type: 'user', id: 'u1' } },
    ])
    expect(calls.map(call => call.url.pathname)).toEqual(['/v1/issues/7', '/v1/issues/gone'])
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer token-secret-abc123')
    expect((await store.getRecord('t1', ref('7')))?.title).toBe('Fetched 7')
    expect(await store.getRecord('t1', ref('gone'))).toBeUndefined()
    expect(events).toHaveLength(1)
    expect(events[0]!.records.map(record => record.id)).toEqual(['7'])
    expect(events[0]!.deleted).toEqual([ref('gone')])
  })

  it('tells the listeners about deletes, and stops after unsubscribe', async () => {
    const { biscuit, store } = setup()
    const connection = await connect(store)
    const listener = vi.fn()
    const off = biscuit.onChange(listener)
    await biscuit.apply(connection, [upsert('1'), upsert('2')])
    await biscuit.apply(connection, [
      { op: 'delete', ref: ref('1') },
      upsert('2', { deleted: true }),
    ])
    expect(listener).toHaveBeenCalledTimes(2)
    expect(listener.mock.calls[1]![0]).toMatchObject({
      tenant: 't1',
      records: [],
      deleted: [ref('1'), ref('2')],
    })
    await biscuit.apply(connection, [])
    await biscuit.apply(connection, [{ op: 'delete', ref: ref('never-there') }])
    expect(listener).toHaveBeenCalledTimes(2)
    off()
    await biscuit.apply(connection, [upsert('3')])
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('calls each listener, then throws the first listener error', async () => {
    const { biscuit, store } = setup()
    const connection = await connect(store)
    const second = vi.fn()
    biscuit.onChange(() => {
      throw new Error('listener down')
    })
    biscuit.onChange(second)
    expect((await errorOf(biscuit.apply(connection, [upsert('1')]))).message).toBe('listener down')
    expect(second).toHaveBeenCalledTimes(1)
    expect(await store.getRecord('t1', ref('1'))).toBeDefined()
  })

  it('refuses a change of another connector and a connection with no tenant', async () => {
    const { biscuit, store } = setup()
    const connection = await connect(store)
    const foreign: Change = { op: 'upsert', record: personRecord('chat', 'u1') }
    expect((await errorOf(biscuit.apply(connection, [foreign]))).code).toBe('INVALID_INPUT')
    expect((await errorOf(biscuit.apply({ ...connection, tenant: '' }, [upsert('1')]))).code).toBe(
      'REFUSED',
    )
    expect(
      await store.getRecord('t1', { connector: 'chat', type: 'user', id: 'u1' }),
    ).toBeUndefined()
  })

  it('runs the link pass for the changed records', async () => {
    const { biscuit, store } = setup({ personRules: [emailRule] })
    const acmeConnection = await connect(store)
    const chatConnection = await connect(store, { connector: 'chat', account: 'workspace-1' })
    await biscuit.apply(acmeConnection, [
      upsert('5'),
      { op: 'upsert', record: personRecord('acme', 'a1', { email: 'Ann@Example.com' }) },
    ])
    await biscuit.apply(chatConnection, [
      {
        op: 'upsert',
        record: {
          connector: 'chat',
          type: 'message',
          id: 'm1',
          data: {},
          text: 'See https://acme.test/issues/5 and ACME-6.',
        },
      },
      { op: 'upsert', record: personRecord('chat', 'c1', { email: 'ann@example.com' }) },
    ])
    const message = { connector: 'chat', type: 'message', id: 'm1' }
    expect(await store.links('t1', message)).toEqual([
      { from: message, to: ref('5'), relation: 'mentions', source: 'url' },
      { from: message, to: ref('6'), relation: 'mentions', source: 'key' },
    ])
    const dev = setup({ store, mode: 'development' })
    const people = await dev.biscuit.links(
      { connector: 'chat', type: 'user', id: 'c1' },
      { tenant: 't1' },
    )
    expect(
      people.map(link => [link.from.id, link.to.id, link.relation, link.source]).sort(),
    ).toEqual([
      ['a1', 'c1', 'same-person', 'rule:email'],
      ['c1', 'a1', 'same-person', 'rule:email'],
    ])
    const linked = await dev.biscuit.query({ linkedTo: ref('5') }, { tenant: 't1' })
    expect(linked.records.map(record => record.id)).toEqual(['m1'])
  })

  it('gives a context with the mirror and the http client', async () => {
    const { biscuit, store } = setup({ handler: () => json({ ok: 1 }) })
    const connection = await connect(store)
    await biscuit.apply(connection, [upsert('1')])
    const controller = new AbortController()
    const context = biscuit.context(connection, controller.signal)
    expect(context.tenant).toBe('t1')
    expect(context.signal).toBe(controller.signal)
    expect(context.settings).toEqual({ region: 'eu' })
    expect((await context.record(ref('1')))?.id).toBe('1')
    expect((await context.http.request({ url: '/x' })).data).toEqual({ ok: 1 })
  })
})
