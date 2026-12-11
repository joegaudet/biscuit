import { harness, signWebhook } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import {
  notion,
  signatureOf,
  validSignature,
  verificationTokenOf,
  WEBHOOK_EVENTS,
  WEBHOOK_SECRET,
} from '../src/index.js'
import {
  COMMENT_ID,
  connection,
  DATABASE_ID,
  DATA_SOURCE_ID,
  DISCUSSION_ID,
  event,
  notionRoutes,
  TASK_ID,
  world,
  WORKSPACE_ID,
} from './fixtures.js'

const TOKEN = 'fake-notion-verification-token-3b1d'

async function setup() {
  return harness(notion, {
    connection,
    secrets: { [WEBHOOK_SECRET]: TOKEN },
    routes: service => notionRoutes(service, world()),
  })
}

const signed = (body: unknown) => signWebhook('notion', { secret: TOKEN, body })
const request = (body: unknown) => ({ ...signed(body), query: {} })
const context = { secret: async () => TOKEN } as never
const at = (type: string, id: string) => ({ connector: 'notion', type, id })

describe('signature', () => {
  it('matches the scheme of the SDK: sha256= and the hex HMAC of the raw body', () => {
    const { headers, rawBody } = signed({ a: 1 })
    expect(signatureOf(rawBody, TOKEN)).toBe(headers['x-notion-signature'])
    expect(validSignature(rawBody, headers['x-notion-signature'], TOKEN)).toBe(true)
    expect(
      validSignature(
        rawBody,
        headers['x-notion-signature']!.toUpperCase().replace('SHA256=', 'sha256='),
        TOKEN,
      ),
    ).toBe(true)
    expect(validSignature(`${rawBody} `, headers['x-notion-signature'], TOKEN)).toBe(false)
    expect(validSignature(rawBody, headers['x-notion-signature'], 'another-token')).toBe(false)
    expect(validSignature(rawBody, undefined, TOKEN)).toBe(false)
    expect(validSignature(rawBody, 'sha256=abc', TOKEN)).toBe(false)
    expect(validSignature(rawBody, headers['x-notion-signature']!.slice(7), TOKEN)).toBe(false)
  })

  it('accepts a good signature and throws WEBHOOK_SIGNATURE for a bad one', async () => {
    const good = request(event('page.created', { id: TASK_ID, type: 'page' }))
    await expect(notion.webhooks!.verify(good, context)).resolves.toBeUndefined()
    // The header name can have any case.
    const upper = {
      ...good,
      headers: { 'X-Notion-Signature': good.headers['x-notion-signature']! },
    }
    await expect(notion.webhooks!.verify(upper, context)).resolves.toBeUndefined()
    for (const bad of [
      { ...good, rawBody: good.rawBody.replace('page.created', 'page.deleted') },
      { ...good, headers: {} },
      { ...good, headers: { 'x-notion-signature': 'sha256=' + '0'.repeat(64) } },
    ]) {
      await expect(notion.webhooks!.verify(bad, context)).rejects.toMatchObject({
        code: 'WEBHOOK_SIGNATURE',
      })
    }
  })

  it('answers 401 through the runtime and applies nothing', async () => {
    const h = await setup()
    const good = signed(event('page.created', { id: TASK_ID, type: 'page' }))
    const out = await h.deliver({
      headers: { 'x-notion-signature': 'sha256=' + 'f'.repeat(64) },
      rawBody: good.rawBody,
    })
    expect(out.status).toBe(401)
    expect(h.service.requests).toHaveLength(0)
  })

  it('answers the first request of a subscription and gives the token to the host app', async () => {
    const rawBody = JSON.stringify({ verification_token: TOKEN })
    expect(verificationTokenOf(rawBody)).toBe(TOKEN)
    expect(
      verificationTokenOf(JSON.stringify(event('page.created', { id: TASK_ID, type: 'page' }))),
    ).toBeUndefined()
    expect(verificationTokenOf('not json')).toBeUndefined()
    const h = await setup()
    const out = await h.deliver({ headers: {}, rawBody })
    expect(out).toMatchObject({ status: 200, body: 'OK' })
    // The token is not in the answer.
    expect(JSON.stringify(out)).not.toContain(TOKEN)
  })
})

describe('events', () => {
  it('reads the delivery id and the account of an event', () => {
    const one = request(event('page.created', { id: TASK_ID, type: 'page' }))
    const again = request({
      ...event('page.created', { id: TASK_ID, type: 'page' }),
      attempt_number: 2,
    })
    expect(notion.webhooks!.deliveryId!(one)).toBe(`evt-page.created-${TASK_ID}`)
    expect(notion.webhooks!.deliveryId!(again)).toBe(notion.webhooks!.deliveryId!(one))
    expect(notion.webhooks!.account(one)).toBe(WORKSPACE_ID)
    expect(notion.webhooks!.account({ headers: {}, rawBody: 'x', query: {} })).toBeUndefined()
  })

  it('turns each of the 32 event types into its changes', async () => {
    const h = await setup()
    const entityOf: Record<string, { id: string; type: string }> = {
      page: { id: TASK_ID, type: 'page' },
      database: { id: DATABASE_ID, type: 'database' },
      data_source: { id: DATA_SOURCE_ID, type: 'data_source' },
      comment: { id: COMMENT_ID, type: 'comment' },
      file_upload: { id: 'a3f9d3e2-1abc-42de-b904-badc0ffee000', type: 'file_upload' },
      view: { id: 'a3f9d3e2-1abc-42de-b904-badc0ffee001', type: 'view' },
    }
    expect(Object.keys(WEBHOOK_EVENTS)).toHaveLength(32)
    for (const [type, handling] of Object.entries(WEBHOOK_EVENTS)) {
      const entity = entityOf[type.split('.')[0]!]!
      const data =
        entity.type === 'comment'
          ? {
              parent: { id: TASK_ID, type: 'page' },
              page_id: TASK_ID,
              discussion_id: DISCUSSION_ID,
            }
          : { parent: { id: DATABASE_ID, type: 'database' } }
      const changes = await notion.webhooks!.changes(
        request(event(type, entity, data)),
        h.context(),
      )
      if (handling.op === 'ignore') {
        expect(changes, type).toEqual([])
        continue
      }
      expect(changes[0], type).toEqual({ op: handling.op, ref: at(handling.type, entity.id) })
      if (handling.type === 'page') {
        expect(changes, type).toEqual([
          { op: handling.op, ref: at('page', TASK_ID) },
          { op: handling.op, ref: at('task', TASK_ID) },
        ])
      } else if (type === 'comment.created' || type === 'comment.updated') {
        // The mirror has no record of the discussion yet: the event gives a thread.
        expect(changes[1], type).toMatchObject({
          op: 'upsert',
          record: {
            type: 'discussion',
            id: DISCUSSION_ID,
            shared: { type: 'thread', container: TASK_ID, startedAt: '2026-12-11T10:00:00.000Z' },
          },
        })
      } else {
        expect(changes, type).toHaveLength(1)
      }
    }
    expect(
      await notion.webhooks!.changes(
        request({ type: 'unknown.event', entity: { id: 'x' } }),
        h.context(),
      ),
    ).toEqual([])
  })

  it('reads the page of an event again and writes it to the mirror', async () => {
    const h = await setup()
    const body = event(
      'page.properties_updated',
      { id: TASK_ID, type: 'page' },
      {
        parent: { id: DATABASE_ID, type: 'database', data_source_id: DATA_SOURCE_ID },
        updated_properties: ['st%40t'],
      },
    )
    const out = await h.deliver(signed(body))
    expect(out).toMatchObject({ status: 200, body: 'OK' })
    const page = await h.biscuit.get(at('page', TASK_ID), h.caller)
    expect(page).toMatchObject({ title: 'Ship the connector', scope: DATABASE_ID })
    expect(page!.text).toContain('Write the tests')
    const work = await h.biscuit.get(at('task', TASK_ID), h.caller)
    expect(work!.shared).toMatchObject({ type: 'work-item', state: 'in-progress' })
    // The same event again is dropped.
    expect(await h.deliver(signed(body))).toMatchObject({ status: 200, body: 'Duplicate delivery' })

    // A new comment: the comment is read, and its thread comes from the event.
    await h.deliver(
      signed(
        event(
          'comment.created',
          { id: COMMENT_ID, type: 'comment' },
          {
            parent: { id: TASK_ID, type: 'page' },
            page_id: TASK_ID,
            discussion_id: DISCUSSION_ID,
          },
        ),
      ),
    )
    expect(await h.biscuit.get(at('comment', COMMENT_ID), h.caller)).toMatchObject({
      scope: DATABASE_ID,
      shared: { type: 'message', thread: at('discussion', DISCUSSION_ID) },
    })
    expect(await h.biscuit.get(at('discussion', DISCUSSION_ID), h.caller)).toMatchObject({
      scope: DATABASE_ID,
      shared: { type: 'thread', container: TASK_ID },
    })

    // A deleted page leaves the mirror, with its task.
    await h.deliver(
      signed(
        event(
          'page.deleted',
          { id: TASK_ID, type: 'page' },
          { parent: { id: DATABASE_ID, type: 'database' } },
        ),
      ),
    )
    expect(await h.biscuit.get(at('page', TASK_ID), h.caller)).toBeUndefined()
    expect(await h.biscuit.get(at('task', TASK_ID), h.caller)).toBeUndefined()
  })

  it('ignores an event of a workspace with no connection', async () => {
    const h = await setup()
    const body = {
      ...event('page.created', { id: TASK_ID, type: 'page' }),
      workspace_id: '00000000-0000-4000-8000-00000000abcd',
    }
    expect(await h.deliver(signed(body))).toMatchObject({ status: 200, body: 'No connection' })
  })
})
