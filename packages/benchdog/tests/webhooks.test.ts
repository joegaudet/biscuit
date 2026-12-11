import { harness, signWebhook, webhookRequest } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { benchdog, verifySignature } from '../src/index.js'
import {
  ACCOUNT,
  BASE_URL,
  VECTOR_ENTRIES,
  WEBHOOK_SECRET_VALUE,
  benchdogRoutes,
  entry,
} from './fake-benchdog.js'

const setup = () =>
  harness(benchdog, {
    connection: { account: ACCOUNT, meta: { baseUrl: BASE_URL } },
    secrets: { webhookSecret: WEBHOOK_SECRET_VALUE },
    routes: service => void benchdogRoutes(service),
  })
const signed = (body: unknown, query: Record<string, string> = { account: ACCOUNT }) =>
  webhookRequest('benchdog', { secret: WEBHOOK_SECRET_VALUE, body, query })
const flagRef = (id: string) => ({ connector: 'benchdog', type: 'flag', id })

describe('signature', () => {
  it('accepts the signature that `webhookSink` of Benchdog makes', () => {
    // `sha256=<hex HMAC-SHA256 of the body>`, as `signWebhook` of packages/core/src/sinks.ts.
    const { headers, rawBody } = signWebhook('benchdog', {
      secret: 's3cret',
      body: VECTOR_ENTRIES[0],
    })
    expect(headers['x-benchdog-signature']).toMatch(/^sha256=[0-9a-f]{64}$/)
    expect(verifySignature(rawBody, headers['x-benchdog-signature'], 's3cret')).toBe(true)
    expect(verifySignature(rawBody, headers['x-benchdog-signature'], 'wrong')).toBe(false)
    expect(verifySignature(`${rawBody} `, headers['x-benchdog-signature'], 's3cret')).toBe(false)
    expect(verifySignature(rawBody, undefined, 's3cret')).toBe(false)
    expect(verifySignature(rawBody, 'sha256=00', 's3cret')).toBe(false)
  })

  it('answers 401 and applies nothing for a bad signature', async () => {
    const h = await setup()
    const request = signed(VECTOR_ENTRIES[0])
    const response = await h.deliver({ ...request, rawBody: request.rawBody.replace('Joe', 'Eve') })
    expect(response.status).toBe(401)
    expect(await h.store.getRecord('tenant-1', flagRef('production/new-checkout'))).toBeUndefined()
  })
})

describe('events', () => {
  it('writes the audit entry and the flag of a flag.create', async () => {
    const h = await setup()
    expect((await h.deliver(signed(VECTOR_ENTRIES[0]))).status).toBe(200)
    const flag = await h.store.getRecord('tenant-1', flagRef('production/new-checkout'))
    expect(flag).toMatchObject({
      data: { environment: 'production', key: 'new-checkout', gates: { percentageOfActors: 5 } },
      updatedAt: '2026-12-01T12:00:00.000Z',
      scope: 'production',
    })
    expect(
      await h.store.getRecord('tenant-1', {
        connector: 'benchdog',
        type: 'audit_entry',
        id: 'production/1',
      }),
    ).toMatchObject({ title: 'flag.create new-checkout' })
  })

  it('removes the flag of a flag.delete, and drops a resend', async () => {
    const h = await setup()
    await h.deliver(signed(VECTOR_ENTRIES[0]))
    const gone = entry('production', 3, {
      flag: 'new-checkout',
      action: 'flag.delete',
      before: { key: 'new-checkout' },
    })
    expect((await h.deliver(signed(gone))).body).toBe('OK')
    expect(await h.store.getRecord('tenant-1', flagRef('production/new-checkout'))).toBeUndefined()
    expect((await h.deliver(signed(gone))).body).toBe('Duplicate delivery')
  })

  it('reads the flag again for an entry with no state', async () => {
    const h = await setup()
    const halted = entry('staging', 3, { flag: 'dark-mode', action: 'rollout.halted' })
    expect((await h.deliver(signed(halted))).status).toBe(200)
    expect(await h.store.getRecord('tenant-1', flagRef('staging/dark-mode'))).toMatchObject({
      data: { key: 'dark-mode', enabled: false },
    })
    expect(h.service.requestsTo('GET', '/environments/{env}/flags/{key}')).toHaveLength(1)
  })

  it('ignores a delivery with no account in the URL, or with an unknown one', async () => {
    const h = await setup()
    expect((await h.deliver(signed(VECTOR_ENTRIES[0], {}))).body).toBe('Ignored')
    expect(
      (await h.deliver(signed(VECTOR_ENTRIES[1], { account: 'other.invalid/api' }))).body,
    ).toBe('No connection')
  })

  it('has a delivery id from the hash chain', () => {
    const id = benchdog.webhooks?.deliveryId?.(signed(VECTOR_ENTRIES[0]))
    expect(id).toBe(`production:1:${String(VECTOR_ENTRIES[0]?.hash)}`)
    expect(benchdog.webhooks?.deliveryId?.(signed('not json'))).toBeUndefined()
  })
})
