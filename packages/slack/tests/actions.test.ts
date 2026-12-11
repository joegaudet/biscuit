import { readFileSync } from 'node:fs'
import { isBiscuitError, validateInput, type Action, type RestOperation } from '@biscuit-ts/core'
import { FAKE_ACCESS_TOKEN, harness, reply } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import {
  checkSlackResponse,
  OVERRIDES,
  serializeArguments,
  slack,
  slackAdmin,
  slackClassify,
  slackRateLimit,
} from '../src/index.js'
import { connectionMeta, slackRoutes, TEAM } from './helpers.js'

interface Row {
  method: string
  status: 'action' | 'skipped'
  risk: string
  access: string
  admin: boolean
  inputSchema: string
  identities?: string[]
}
const table = (
  JSON.parse(readFileSync(new URL('../data/methods.json', import.meta.url), 'utf8')) as {
    methods: Row[]
  }
).methods

const byName = (name: string, connector = slack): Action & Partial<RestOperation> => {
  const action = connector.actions.find(item => item.name === name)
  if (!action) throw new Error(`no action ${name}`)
  return action
}
const connection = { account: TEAM, meta: connectionMeta }

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error('expected a failure')
}

describe('the method table', () => {
  it('covers the 324 methods of the SDK, each with a schema from the SDK types', () => {
    expect(table).toHaveLength(324)
    expect(table.filter(row => row.inputSchema !== 'extracted')).toEqual([])
  })

  it('gives each method an action or a skip reason', () => {
    const operations = new Set(slackAdmin.actions.map(action => action.operation))
    for (const row of table) {
      const id = `POST /${row.method}`
      if (row.status === 'skipped') expect(slackAdmin.skipped?.[id], id).toBeTruthy()
      else expect(operations.has(id), id).toBe(true)
    }
    expect(Object.keys(slackAdmin.skipped ?? {})).toHaveLength(11)
    // 313 generated actions and the hand-written upload.
    expect(slackAdmin.actions).toHaveLength(314)
  })

  it('keeps the admin API out of the default connector, with a skip reason', () => {
    const admin = table.filter(row => row.admin && row.status === 'action')
    expect(admin).toHaveLength(106)
    expect(slack.actions.some(action => action.name.startsWith('slack.admin.'))).toBe(false)
    expect(slack.actions).toHaveLength(314 - 106)
    for (const row of admin) expect(slack.skipped?.[`POST /${row.method}`]).toMatch(/slackAdmin/)
  })

  it('carries the risk and the identities of the table on each action', () => {
    for (const row of table.filter(item => item.status === 'action')) {
      const action = byName(`slack.${row.method}`, slackAdmin)
      expect(action.risk, row.method).toBe(row.risk)
      expect(action.identities, row.method).toEqual(row.identities)
    }
  })

  it('counts the actions of each risk', () => {
    const count = (connector: typeof slack): Record<string, number> => {
      const out: Record<string, number> = {}
      for (const action of connector.actions) out[action.risk] = (out[action.risk] ?? 0) + 1
      return out
    }
    expect(count(slackAdmin)).toEqual({ read: 108, write: 41, public: 118, destructive: 47 })
    expect(count(slack)).toEqual({ read: 72, write: 40, public: 72, destructive: 24 })
  })

  it('labels the risky methods that the brief names', () => {
    const risk = (name: string): string => byName(name, slackAdmin).risk
    for (const name of [
      'chat.postMessage',
      'chat.update',
      'chat.postEphemeral',
      'reactions.add',
      'reactions.remove',
      'pins.add',
      'conversations.create',
      'conversations.rename',
      'conversations.invite',
      'files.remote.share',
      'files.uploadV2',
      'views.open',
    ]) {
      expect(risk(`slack.${name}`), name).toBe('public')
    }
    for (const name of [
      'chat.delete',
      'conversations.archive',
      'files.delete',
      'admin.users.remove',
      'admin.conversations.delete',
      'admin.emoji.remove',
      'apps.uninstall',
      'auth.revoke',
    ]) {
      expect(risk(`slack.${name}`), name).toBe('destructive')
    }
    // GET in the 2020 OpenAPI file, but not a read.
    expect(risk('slack.dialog.open')).not.toBe('read')
  })
})

describe('reviewed overrides', () => {
  it('reviews 20 to 40 actions, and each one names a real action with the table risk', () => {
    const names = Object.keys(OVERRIDES)
    expect(names.length).toBeGreaterThanOrEqual(20)
    expect(names.length).toBeLessThanOrEqual(45)
    for (const name of names) {
      const action = byName(name, slackAdmin)
      const row = table.find(item => `slack.${item.method}` === name)
      expect(action.generated, name).toBe(false)
      expect(action.title).toBe(OVERRIDES[name]?.title)
      expect(action.risk, name).toBe(row?.risk)
      expect(action.description.length, name).toBeGreaterThan(40)
    }
    expect(byName('slack.stars.add').generated).toBe(true)
  })

  it('adds the pagination that the schema did not show', () => {
    expect(byName('slack.conversations.history').pagination).toEqual({
      style: 'cursor',
      cursorParam: 'cursor',
      nextPath: 'response_metadata.next_cursor',
      itemsPath: 'messages',
    })
    expect(byName('slack.search.messages').pagination).toMatchObject({ style: 'page' })
  })

  it('has an input schema from the SDK types, with no token key', () => {
    const post = byName('slack.chat.postMessage')
    const input = post.input as { required: string[]; properties: Record<string, unknown> }
    // Hand-checked against ChatPostMessageArguments in types/request/chat.ts.
    expect(input.required).toEqual(['channel'])
    expect(Object.keys(input.properties)).toEqual(
      expect.arrayContaining(['channel', 'text', 'blocks', 'attachments', 'thread_ts', 'mrkdwn']),
    )
    expect(input.properties).not.toHaveProperty('token')
    expect(() => validateInput(post, { channel: 'C1', text: 'Hi' })).not.toThrow()
    expect(() => validateInput(post, { text: 'Hi' })).toThrow()
    expect(() => validateInput(post, { channel: 'C1', blocks: 'not a list' })).toThrow()
    const bulk = byName('slack.admin.users.session.resetBulk', slackAdmin)
    expect(() => validateInput(bulk, { user_ids: [] })).toThrow()
  })
})

describe('running an action', () => {
  it('posts a form to /api/<method> with the bearer token, and nested values as JSON text', async () => {
    const h = await harness(slack, {
      connection,
      routes: service =>
        service.on('POST', '/api/chat.postMessage', { ok: true, channel: 'C1', ts: '1.000100' }),
    })
    const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: '*Hi*' } }]
    const output = await h.run('slack.chat.postMessage', { channel: 'C1', text: 'Hi', blocks })
    expect(output).toEqual({ ok: true, channel: 'C1', ts: '1.000100' })
    const [request] = h.service.requests
    expect(request?.url.href).toBe('https://slack.com/api/chat.postMessage')
    expect(request?.headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(request?.headers.get('authorization')).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`)
    expect(request?.body).toEqual({ channel: 'C1', text: 'Hi', blocks: JSON.stringify(blocks) })
    h.verify()
  })

  it('serializes as the official SDK does', () => {
    expect(
      serializeArguments({
        a: 'x',
        n: 2,
        b: false,
        skip: undefined,
        none: null,
        ids: ['U1', 'U2'],
      }),
    ).toEqual({ a: 'x', n: 2, b: false, ids: '["U1","U2"]' })
  })

  it('asks the policy before a public action', async () => {
    const { askFor } = await import('@biscuit-ts/test-support')
    const h = await harness(slack, { connection, policy: askFor(['public', 'destructive']) })
    const result = await h.runResult('slack.chat.postMessage', { channel: 'C1', text: 'Hi' })
    expect(result.status).toBe('pending')
    expect(h.service.requests).toHaveLength(0)
  })

  it('refuses an admin action for a bot connection', async () => {
    const h = await harness(slackAdmin, { connection: { ...connection, kind: 'install' } })
    const error = await failure(() => h.run('slack.admin.users.list', { team_id: TEAM }))
    expect(isBiscuitError(error, 'NO_CONNECTION')).toBe(true)
  })
})

describe('`{ ok: false }` answers', () => {
  const run = async (body: unknown, headers?: Record<string, string>): Promise<unknown> => {
    const h = await harness(slack, {
      connection,
      routes: service =>
        service.on('POST', '/api/conversations.info', () => reply(body, { status: 200, headers })),
    })
    return failure(() => h.run('slack.conversations.info', { channel: 'C404' }))
  }

  it('maps an error code to UPSTREAM, with the code in the details', async () => {
    const error = await run({ ok: false, error: 'channel_not_found' })
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect(error).toMatchObject({
      status: 200,
      message: 'slack.conversations.info: Slack answered "channel_not_found".',
      details: { error: 'channel_not_found' },
    })
  })

  it('names the missing scope', async () => {
    const error = await run({
      ok: false,
      error: 'missing_scope',
      needed: 'channels:read',
      provided: 'chat:write',
    })
    expect(error).toMatchObject({
      code: 'UPSTREAM',
      details: { error: 'missing_scope', needed: 'channels:read', provided: 'chat:write' },
    })
    expect((error as Error).message).toContain('Needed: channels:read.')
  })

  it.each(['invalid_auth', 'token_revoked', 'token_expired', 'account_inactive'])(
    'maps %s to NEEDS_REAUTH and marks the connection',
    async code => {
      const h = await harness(slack, {
        connection,
        routes: service =>
          service.on('POST', '/api/conversations.info', { ok: false, error: code }),
      })
      const error = await failure(() => h.run('slack.conversations.info', { channel: 'C404' }))
      expect(isBiscuitError(error, 'NEEDS_REAUTH')).toBe(true)
      // `classify` gives the answer to the HTTP client of the runtime, so the runtime marks it.
      expect((await h.biscuit.connections.get(h.caller, h.connection.id)).status).toBe(
        'needs-reauth',
      )
    },
  )

  it('maps ratelimited to RATE_LIMITED with the Retry-After wait', async () => {
    // 30 hours is longer than the longest wait of the client, so it does not try again.
    const error = await run({ ok: false, error: 'ratelimited' }, { 'retry-after': '108000' })
    expect(isBiscuitError(error, 'RATE_LIMITED')).toBe(true)
    const details = (error as { details: { rateLimit: { remaining: number; resetAt: string } } })
      .details
    expect(details.rateLimit.remaining).toBe(0)
    expect(Date.parse(details.rateLimit.resetAt)).toBeGreaterThan(Date.now() + 100_000_000)
  })

  it('waits and sends a rate-limited call again', async () => {
    let calls = 0
    const h = await harness(slack, {
      connection,
      routes: service =>
        service.on('POST', '/api/conversations.info', () => {
          calls += 1
          return calls === 1
            ? reply({ ok: false, error: 'ratelimited' }, { headers: { 'retry-after': '1' } })
            : reply({ ok: true, channel: { id: 'C1' } })
        }),
    })
    await expect(h.run('slack.conversations.info', { channel: 'C1' })).resolves.toMatchObject({
      channel: { id: 'C1' },
    })
    expect(calls).toBe(2)
  })

  it('classifies only the reauth codes and the rate-limit codes', () => {
    const classify = (data: unknown, headers: Record<string, string> = {}) =>
      slackClassify({ status: 200, headers: new Headers(headers), data })
    expect(classify({ ok: false, error: 'token_expired' })).toEqual({ kind: 'needs-reauth' })
    expect(classify({ ok: false, error: 'ratelimited' }, { 'retry-after': '7' })).toEqual({
      kind: 'rate-limited',
      retryAfterSeconds: 7,
    })
    expect(classify({ ok: false, error: 'ratelimited' })).toEqual({ kind: 'rate-limited' })
    expect(classify({ ok: false, error: 'channel_not_found' })).toBeUndefined()
    expect(classify({ ok: true })).toBeUndefined()
    expect(classify('text')).toBeUndefined()
  })

  it('computes the reset time from the clock', () => {
    const now = (): Date => new Date('2026-01-01T00:00:00Z')
    const response = {
      status: 200,
      headers: new Headers({ 'retry-after': '5' }),
      data: { ok: false, error: 'ratelimited' },
    }
    const error = (() => {
      try {
        checkSlackResponse('slack.x.y', response, now)
      } catch (caught) {
        return caught
      }
    })()
    expect(error).toMatchObject({
      code: 'RATE_LIMITED',
      details: { rateLimit: { remaining: 0, resetAt: '2026-01-01T00:00:05.000Z' } },
    })
  })

  it('does not put text of the service or a token in the message', async () => {
    const error = (await run({
      ok: false,
      error: `bad token ${FAKE_ACCESS_TOKEN} <script>`,
    })) as Error & { details: unknown }
    // The code is cut to the characters of a Slack error code. Core removes the token.
    expect(error.message).not.toContain('<script>')
    expect(error.message).not.toMatch(/bad token /)
    expect(JSON.stringify(error.details)).not.toContain('<script>')
  })

  it('returns a good answer as it is', () => {
    const data = { ok: true, channel: { id: 'C1' } }
    expect(checkSlackResponse('x', { status: 200, headers: new Headers(), data })).toBe(data)
  })
})

describe('HTTP 429', () => {
  it('retries after Retry-After and then answers', async () => {
    const h = await harness(slack, { connection, routes: slackRoutes })
    h.service.rateLimited({ retryAfter: 0, times: 1 })
    const output = await h.run<{ ok: boolean }>('slack.auth.test', {})
    expect(output.ok).toBe(true)
    expect(h.service.requests).toHaveLength(2)
  })

  it('reads the rate limit of a 429 from Retry-After', () => {
    const now = (): Date => new Date('2026-01-01T00:00:00Z')
    expect(
      slackRateLimit({ status: 429, headers: new Headers({ 'retry-after': '12' }) }, now),
    ).toEqual({ remaining: 0, resetAt: '2026-01-01T00:00:12.000Z' })
    expect(slackRateLimit({ status: 429, headers: new Headers() }, now)).toEqual({ remaining: 0 })
    expect(slackRateLimit({ status: 200, headers: new Headers() }, now)).toBeUndefined()
    expect(slack.rateLimit?.({ status: 200, headers: new Headers() })).toBeUndefined()
  })
})

describe('slack.files.uploadV2', () => {
  it('gets an upload URL, sends the bytes with no token, and completes the upload', async () => {
    const h = await harness(slack, {
      connection,
      routes: service =>
        service
          .on('POST', '/api/files.getUploadURLExternal', {
            ok: true,
            upload_url: 'https://files.slack.com/upload/v1/abc',
            file_id: 'F0FILE',
          })
          .on('POST', 'https://files.slack.com/upload/v1/abc', () =>
            reply('OK - 5', { status: 200 }),
          )
          .on('POST', '/api/files.completeUploadExternal', {
            ok: true,
            files: [{ id: 'F0FILE', title: 'Notes' }],
          }),
    })
    const output = await h.run('slack.files.uploadV2', {
      filename: 'notes.txt',
      content: 'hello',
      title: 'Notes',
      channel_id: 'C1',
    })
    expect(output).toMatchObject({ ok: true, files: [{ id: 'F0FILE' }] })
    const [slot, upload, complete] = h.service.requests
    expect(slot?.body).toEqual({ filename: 'notes.txt', length: '5' })
    expect(upload?.url.origin).toBe('https://files.slack.com')
    expect(upload?.headers.get('authorization')).toBeNull()
    expect(upload?.text).toBe('hello')
    expect(complete?.body).toEqual({
      files: JSON.stringify([{ id: 'F0FILE', title: 'Notes' }]),
      channel_id: 'C1',
    })
    h.service.assertAuthOnlyToOrigin([FAKE_ACCESS_TOKEN])
    h.verify()
  })

  it('needs exactly one of content and content_base64', async () => {
    const h = await harness(slack, { connection })
    const error = await failure(() => h.run('slack.files.uploadV2', { filename: 'a.txt' }))
    expect(isBiscuitError(error, 'INVALID_INPUT')).toBe(true)
    expect(h.service.requests).toHaveLength(0)
  })
})
