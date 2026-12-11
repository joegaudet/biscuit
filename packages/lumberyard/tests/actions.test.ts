import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parity, readOpenApi } from '@biscuit-ts/codegen'
import { harness, reply } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { lumberyard, rateLimit, skipped } from '../src/index.js'
import {
  BASE_URL,
  FAKE_KB_TOKEN,
  NOTE_CURRENT,
  NOTE_DRAFT,
  PRD,
  T_OPEN,
  lumberyardRoutes,
} from './fake-lumberyard.js'

const root = new URL('..', import.meta.url).pathname
const schemaFile = `${root}schema/openapi.json`
const setup = () =>
  harness(lumberyard, {
    connection: { meta: { baseUrl: BASE_URL } },
    credentials: { accessToken: FAKE_KB_TOKEN },
    routes: service => void lumberyardRoutes(service),
  })

describe('parity with contract/openapi.json', () => {
  const schema = readOpenApi(readFileSync(schemaFile, 'utf8'), { connector: 'lumberyard' })

  it('has an action or a skip reason for each of the 4 operations', () => {
    expect(schema).toHaveLength(4)
    expect(parity(schema, lumberyard.actions, lumberyard.skipped).missing).toEqual([])
  })

  it('has generated code that is current', () => {
    const out = execFileSync('pnpm', ['run', 'codegen:check'], { cwd: root, encoding: 'utf8' })
    expect(out).toContain('2 operations, current')
  })
})

describe('the actions', () => {
  it('are four reads, and nothing else', () => {
    expect(lumberyard.actions.map(action => [action.name, action.risk])).toEqual([
      ['lumberyard.threads.list', 'read'],
      ['lumberyard.documents.list', 'read'],
      ['lumberyard.documents.get', 'read'],
      ['lumberyard.index.get', 'read'],
    ])
    for (const action of lumberyard.actions) {
      expect(action.generated, action.name).toBe(false)
      expect('method' in action ? action.method : 'GET', action.name).toBe('GET')
    }
  })

  it('gives a reason with a place in the code for each write', () => {
    const covered = new Set(lumberyard.actions.map(action => action.operation))
    for (const [operation, reason] of Object.entries(skipped)) {
      expect(reason.length, operation).toBeGreaterThan(40)
      expect(covered.has(operation), operation).toBe(false)
    }
    for (const key of [
      'POST /api/documents/{id}/publish',
      'PATCH /api/storage',
      'PUT /api/storage/database',
      'dovetail:comment-thread.create',
      'dovetail:comment-thread.resolve',
      'dovetail:comment.create',
      'dovetail:comment.edit',
      'dovetail:comment.delete',
      'dovetail:document.create',
      'dovetail:document.update',
      'dovetail:document.body',
    ]) {
      expect(skipped[key], key).toMatch(/server\/src\/app\.ts:\d+/)
    }
    expect(lumberyard.webhooks).toBeUndefined()
  })

  it('lists the threads of a page with the token as a Bearer header', async () => {
    const h = await setup()
    const out = (await h.run('lumberyard.threads.list', { page: PRD, state: 'open' })) as {
      data: { id: string }[]
      included: { type: string }[]
    }
    expect(out.data.map(thread => thread.id)).toEqual([T_OPEN])
    expect(out.included.map(item => item.type)).toEqual(['comment', 'comment', 'user', 'user'])
    const [request] = h.service.requestsTo('GET', '/api/threads')
    expect(request?.headers.get('authorization')).toBe(`Bearer ${FAKE_KB_TOKEN}`)
    expect(request?.query.get('page')).toBe(PRD)
    expect(request?.query.get('state')).toBe('open')
  })

  it('lists the notes, newest change first, and reads one note', async () => {
    const h = await setup()
    const list = (await h.run('lumberyard.documents.list', {})) as { data: { id: string }[] }
    expect(list.data.map(note => note.id)).toEqual([NOTE_CURRENT, NOTE_DRAFT])
    const one = (await h.run('lumberyard.documents.get', { id: NOTE_DRAFT })) as {
      data: { attributes: { title: string } }
    }
    expect(one.data.attributes.title).toBe('Open questions for the next review')
  })

  it('reads the index of the pages', async () => {
    const h = await setup()
    const index = (await h.run('lumberyard.index.get', {})) as { pages: { id: string }[] }
    expect(index.pages.map(page => page.id)).toEqual([PRD])
  })

  it('gives an error with no token in it when the server refuses the token', async () => {
    const h = await harness(lumberyard, {
      connection: { meta: { baseUrl: BASE_URL } },
      credentials: { accessToken: 'kb_not-a-token-of-the-server' },
      routes: service => void lumberyardRoutes(service),
    })
    const error: unknown = await h.run('lumberyard.documents.list', {}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(String((error as Error).message)).not.toContain('kb_not-a-token')
  })
})

describe('rate limit', () => {
  it('reads Retry-After from a 429 answer and nothing from a 200 answer', () => {
    const limited = reply({}, { status: 429, headers: { 'retry-after': '7' } })
    const limit = rateLimit({ status: 429, headers: new Headers(limited.headers) })
    expect(limit?.remaining).toBe(0)
    const wait = new Date(limit?.resetAt ?? 0).getTime() - Date.now()
    expect(wait).toBeGreaterThan(5000)
    expect(wait).toBeLessThanOrEqual(7000)
    expect(rateLimit({ status: 200, headers: new Headers() })).toBeUndefined()
  })
})
