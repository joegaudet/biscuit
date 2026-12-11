import { harness, signWebhook } from '@biscuit-ts/test-support'
import type { AuthContext, WebhookRequest } from '@biscuit-ts/core'
import { buildSchema, isNonNullType, isObjectType } from 'graphql'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  linear,
  signature,
  SIGNATURE_HEADER,
  TIMESTAMP_TOLERANCE_MS,
  WEBHOOK_TYPES,
  webhookChanges,
  webhooks,
} from '../src/index.js'
import {
  envelope,
  issueData,
  ORG_ID,
  SDL,
  WEBHOOK_DATA_TYPES,
  WEBHOOK_SECRET,
  webhookData,
} from './fixtures.js'
import { routes } from './routes.js'

const context: AuthContext = {
  secret: async name => {
    if (name !== 'signingSecret') throw new Error(`No secret ${name}`)
    return WEBHOOK_SECRET
  },
  fetch: () => Promise.reject(new Error('no network')),
  redirectUri: 'https://app.test/callback',
  settings: {},
}

function signed(body: unknown, headers: Record<string, string> = {}): WebhookRequest {
  const { rawBody, headers: signatureHeaders } = signWebhook('linear', {
    secret: WEBHOOK_SECRET,
    body,
  })
  return { rawBody, headers: { ...headers, ...signatureHeaders }, query: {} }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the fixtures', () => {
  const withSchema = SDL === undefined ? it.skip : it
  withSchema('follow the webhook payload types of the schema', () => {
    const schema = buildSchema(SDL as string)
    const check = (typeName: string, value: Record<string, unknown>): string[] => {
      const type = schema.getType(typeName)
      if (!isObjectType(type)) return [`${typeName} is not a type`]
      const fields = type.getFields()
      return [
        ...Object.keys(value)
          .filter(key => !(key in fields))
          .map(key => `${typeName}.${key} is not in the schema`),
        ...Object.values(fields)
          .filter(field => isNonNullType(field.type) && value[field.name] == null)
          .map(field => `${typeName}.${field.name} is required`),
      ]
    }
    const problems = Object.entries(webhookData).flatMap(([type, data]) => [
      ...check(WEBHOOK_DATA_TYPES[type] as string, data),
      ...check('EntityWebhookPayload', envelope(type, 'update', data)),
    ])
    expect(problems).toEqual([])
    expect(Object.keys(webhookData)).toEqual([...WEBHOOK_TYPES])
  })
})

describe('verify', () => {
  it('accepts a good signature', async () => {
    await expect(
      webhooks.verify(signed(envelope('Issue', 'update', issueData)), context),
    ).resolves.toBeUndefined()
  })

  it('signs as the SDK of Linear does: hex HMAC-SHA256 of the raw body', () => {
    // RFC 4231 test case 2, to pin the algorithm.
    expect(signature('what do ya want for nothing?', 'Jefe')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    )
    expect(SIGNATURE_HEADER).toBe('linear-signature')
  })

  it('refuses a wrong signature, a changed body and a missing header', async () => {
    const good = signed(envelope('Issue', 'update', issueData))
    const bad = [
      { ...good, rawBody: `${good.rawBody} ` },
      { ...good, headers: { 'linear-signature': 'a'.repeat(64) } },
      { ...good, headers: { 'linear-signature': 'not-hex' } },
      { ...good, headers: { 'linear-signature': '' } },
      { ...good, headers: {} },
    ]
    for (const request of bad) {
      const error = await webhooks.verify(request, context).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'WEBHOOK_SIGNATURE' })
      expect(String(error)).not.toContain(WEBHOOK_SECRET)
    }
  })

  it('refuses a stale or a future timestamp, and a body with none', async () => {
    const now = Date.now()
    for (const webhookTimestamp of [
      now - TIMESTAMP_TOLERANCE_MS - 5_000,
      now + TIMESTAMP_TOLERANCE_MS + 5_000,
      undefined,
      'yesterday',
    ]) {
      const request = signed(envelope('Issue', 'update', issueData, { webhookTimestamp }))
      await expect(webhooks.verify(request, context)).rejects.toMatchObject({
        code: 'WEBHOOK_SIGNATURE',
      })
    }
    const recent = signed(
      envelope('Issue', 'update', issueData, { webhookTimestamp: now - 30_000 }),
    )
    await expect(webhooks.verify(recent, context)).resolves.toBeUndefined()
    await expect(webhooks.verify(signed('not json'), context)).rejects.toMatchObject({
      code: 'WEBHOOK_SIGNATURE',
    })
  })

  it('fails with another error when the secret is missing', async () => {
    const noSecret = { ...context, secret: async () => Promise.reject(new Error('missing')) }
    await expect(
      webhooks.verify(signed(envelope('Issue', 'update', issueData)), noSecret),
    ).rejects.not.toMatchObject({ code: 'WEBHOOK_SIGNATURE' })
  })
})

describe('delivery id and account', () => {
  it('uses the Linear-Delivery header', () => {
    const request = signed(envelope('Issue', 'update', issueData), { 'linear-delivery': 'd-1' })
    expect(webhooks.deliveryId?.(request)).toBe('d-1')
  })

  it('falls back to a hash of the body, so a resend has the same id', () => {
    const request = signed(envelope('Issue', 'update', issueData))
    const id = webhooks.deliveryId?.(request)
    expect(id).toMatch(/^body:[0-9a-f]{64}$/)
    expect(webhooks.deliveryId?.({ ...request })).toBe(id)
    expect(webhooks.deliveryId?.(signed(envelope('Issue', 'remove', issueData)))).not.toBe(id)
  })

  it('reads the workspace as the account', () => {
    expect(webhooks.account(signed(envelope('Issue', 'update', issueData)))).toBe(ORG_ID)
    expect(webhooks.account(signed({ type: 'Issue' }))).toBeUndefined()
    expect(webhooks.account(signed('not json'))).toBeUndefined()
  })
})

describe('changes', () => {
  const upserts: [string, string, string][] = [
    ['Issue', 'issue', 'ENG-42'],
    ['Comment', 'comment', 'comment-9'],
    ['Project', 'project', 'project-apollo'],
    ['Cycle', 'cycle', 'cycle-12'],
    ['IssueLabel', 'issue_label', 'label-bug'],
    ['User', 'user', 'user-ada'],
  ]

  it.each(upserts)('%s create and update are upserts of the whole record', (type, native, id) => {
    for (const action of ['create', 'update'] as const) {
      const [first] = webhookChanges(envelope(type, action, webhookData[type] ?? {}))
      expect(first).toMatchObject({
        op: 'upsert',
        record: { connector: 'linear', type: native, id, updatedAt: '2026-11-25T12:00:00.000Z' },
      })
    }
  })

  it.each(upserts)('%s remove is a delete', (type, native, id) => {
    expect(webhookChanges(envelope(type, 'remove', webhookData[type] ?? {}))).toEqual([
      { op: 'delete', ref: { connector: 'linear', type: native, id } },
    ])
  })

  it('maps an issue event with no request to Linear', async () => {
    const request = signed(envelope('Issue', 'update', issueData))
    const h = await harness(linear, { routes, secrets: { signingSecret: WEBHOOK_SECRET } })
    const changes = await webhooks.changes(request, h.context())
    expect(changes).toEqual([
      {
        op: 'upsert',
        record: expect.objectContaining({
          id: 'ENG-42',
          scope: 'team-eng',
          shared: expect.objectContaining({ state: 'in-progress', labels: ['Bug'] }),
        }),
      },
      { op: 'delete', ref: { connector: 'linear', type: 'issue', id: 'OPS-7' } },
    ])
    expect(h.service.requests).toHaveLength(0)
  })

  it('takes the URL of a comment from the envelope', () => {
    const url = 'https://linear.app/acme/issue/ENG-42/fix-login-42#comment-9'
    const [change] = webhookChanges(
      envelope('Comment', 'create', webhookData['Comment'] ?? {}, { url }),
    )
    expect(change).toMatchObject({
      record: { url, shared: { thread: { type: 'issue', id: 'ENG-42' } }, scope: 'team-eng' },
    })
  })

  it('ignores other types and bodies with no data', () => {
    expect(webhookChanges(envelope('Reaction', 'create', { id: 'r-1' }))).toEqual([])
    expect(webhookChanges(envelope('Issue', 'update', {}))).toEqual([])
    expect(webhookChanges(envelope('Issue', 'update', { id: 'issue-1' }))).toEqual([])
    expect(webhookChanges({ type: 'Issue', action: 'update' })).toEqual([])
    expect(webhookChanges({})).toEqual([])
  })
})

describe('through the runtime', () => {
  async function setup() {
    return harness(linear, {
      routes,
      secrets: { signingSecret: WEBHOOK_SECRET },
      connection: { account: ORG_ID },
      mode: 'development',
    })
  }

  it('writes the mirror for a signed event, and drops a resend', async () => {
    const h = await setup()
    const request = signed(envelope('Issue', 'create', issueData), { 'linear-delivery': 'd-7' })
    expect(await h.deliver(request)).toMatchObject({ status: 200, body: 'OK' })
    const record = await h.biscuit.get(
      { connector: 'linear', type: 'issue', id: 'ENG-42' },
      h.caller,
    )
    expect(record).toMatchObject({ title: 'Fix login 42', scope: 'team-eng' })
    expect(await h.deliver(request)).toMatchObject({ status: 200, body: 'Duplicate delivery' })

    const removed = signed(envelope('Issue', 'remove', issueData), { 'linear-delivery': 'd-8' })
    expect(await h.deliver(removed)).toMatchObject({ status: 200 })
    expect(
      await h.biscuit.get({ connector: 'linear', type: 'issue', id: 'ENG-42' }, h.caller),
    ).toBeUndefined()
    expect(h.service.requests).toHaveLength(0)
  })

  it('answers 401 to a bad signature and writes nothing', async () => {
    const h = await setup()
    const request = signed(envelope('Issue', 'create', issueData))
    const response = await h.deliver({ ...request, rawBody: request.rawBody.replace('Fix', 'Fax') })
    expect(response.status).toBe(401)
    expect(
      await h.biscuit.get({ connector: 'linear', type: 'issue', id: 'ENG-42' }, h.caller),
    ).toBeUndefined()
  })

  it('ignores an event of another workspace', async () => {
    const h = await setup()
    const request = signed(envelope('Issue', 'create', issueData, { organizationId: 'org-other' }))
    expect(await h.deliver(request)).toMatchObject({ status: 200, body: 'No connection' })
  })
})
