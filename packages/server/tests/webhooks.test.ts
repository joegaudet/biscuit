import type { WebhookRequest } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { issueRecord, sign } from './fake.js'
import { alice, bob, call, rig } from './helpers.js'

// The bytes of this body are not what JSON.stringify(JSON.parse(body)) gives: spaces, a
// unicode escape, a number with an exponent and a key order that a parser can change.
function oddBody(deliveryTitle: string): string {
  const record = issueRecord('5', { title: deliveryTitle })
  return `{ "account" : "octo",\n  "n": 1.0e2, "caf\\u00e9": "\\u00e9",\n  "changes":[ {"op":"upsert", "record": ${JSON.stringify(record)} } ]  }\n`
}

describe('POST /webhooks/:connector', () => {
  it('passes the exact bytes, the headers and the query to the connector', async () => {
    const { handler, connect, biscuit } = rig()
    await connect(alice)
    const raw = oddBody('From a webhook')
    expect(JSON.stringify(JSON.parse(raw))).not.toBe(raw)
    const out = await call(handler, 'POST', '/webhooks/acme?hub=1', {
      raw,
      headers: {
        'content-type': 'application/json',
        'X-Acme-Signature': sign(raw),
        'x-acme-delivery': 'd-1',
      },
    })
    expect(out.status).toBe(200)
    expect(out.text).toBe('OK')
    expect(out.headers.get('content-type')).toContain('text/plain')
    const record = await biscuit.get({ connector: 'acme', type: 'issue', id: '5' }, alice)
    expect(record?.title).toBe('From a webhook')
    // The event of the account of alice does not reach another tenant.
    expect(await biscuit.get({ connector: 'acme', type: 'issue', id: '5' }, bob)).toBeUndefined()
  })

  it('keeps a byte order mark and spaces, with lower-case headers and the query', async () => {
    const seen: WebhookRequest[] = []
    const made = rig()
    const original = made.biscuit.webhook.bind(made.biscuit)
    made.biscuit.webhook = async (connector, request) => {
      seen.push(request)
      return original(connector, request)
    }
    const raw = '\uFEFF{"type":"challenge","challenge":"abc"}  '
    await call(made.handler, 'POST', '/webhooks/acme?a=1&b=two', {
      raw,
      headers: { 'X-Acme-Signature': sign(raw), 'content-type': 'text/plain' },
    })
    expect(seen).toHaveLength(1)
    // The byte order mark stays: a signature covers it too.
    expect(seen[0]?.rawBody).toBe(raw)
    expect(seen[0]?.headers['x-acme-signature']).toBe(sign(raw))
    expect(seen[0]?.query).toEqual({ a: '1', b: 'two' })
  })

  it('answers the challenge of a service', async () => {
    const { handler } = rig()
    const raw = '{"type":"challenge","challenge":"abc-123"}'
    const out = await call(handler, 'POST', '/webhooks/acme', {
      raw,
      headers: { 'x-acme-signature': sign(raw) },
    })
    expect(out.status).toBe(200)
    expect(out.text).toBe('abc-123')
  })

  it('refuses a bad signature, and applies nothing', async () => {
    const { handler, connect, biscuit } = rig()
    await connect(alice)
    const raw = oddBody('Forged')
    for (const signature of [
      sign(raw, 'wrong-secret'),
      sign(JSON.stringify(JSON.parse(raw))),
      '',
    ]) {
      const out = await call(handler, 'POST', '/webhooks/acme', {
        raw,
        headers: { 'x-acme-signature': signature, 'x-acme-delivery': 'd-2' },
      })
      expect(out.status).toBe(401)
      expect(out.text).toBe('Invalid signature')
    }
    expect(await biscuit.get({ connector: 'acme', type: 'issue', id: '5' }, alice)).toBeUndefined()
    // The refused deliveries did not use up the delivery id.
    const good = await call(handler, 'POST', '/webhooks/acme', {
      raw,
      headers: { 'x-acme-signature': sign(raw), 'x-acme-delivery': 'd-2' },
    })
    expect(good.text).toBe('OK')
  })

  it('drops a resend', async () => {
    const { handler, connect, biscuit } = rig()
    await connect(alice)
    const first = oddBody('First')
    const headers = (raw: string) => ({ 'x-acme-signature': sign(raw), 'x-acme-delivery': 'd-3' })
    expect(
      (await call(handler, 'POST', '/webhooks/acme', { raw: first, headers: headers(first) })).text,
    ).toBe('OK')
    const second = oddBody('Second')
    const again = await call(handler, 'POST', '/webhooks/acme', {
      raw: second,
      headers: headers(second),
    })
    expect(again.status).toBe(200)
    expect(again.text).toBe('Duplicate delivery')
    const record = await biscuit.get({ connector: 'acme', type: 'issue', id: '5' }, alice)
    expect(record?.title).toBe('First')
  })

  it('answers 404 for a connector with no webhooks, and needs no caller', async () => {
    const { handler } = rig()
    expect((await call(handler, 'POST', '/webhooks/chat', { raw: '{}' })).status).toBe(404)
    expect((await call(handler, 'POST', '/webhooks/nope', { raw: '{}' })).status).toBe(404)
    expect((await call(handler, 'GET', '/webhooks/acme')).status).toBe(405)
  })

  it('refuses a webhook that is too large', async () => {
    const { handlerWith } = rig()
    const raw = `{"pad":"${'x'.repeat(500)}"}`
    const out = await call(handlerWith({ maxBodyBytes: 100 }), 'POST', '/webhooks/acme', {
      raw,
      headers: { 'x-acme-signature': sign(raw) },
    })
    expect(out.status).toBe(413)
  })
})
