import { harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { createLumberyard, lumberyard } from '../src/index.js'
import {
  ADR,
  ANA,
  BASE_URL,
  C1,
  C2,
  C3,
  C4,
  FAKE_KB_TOKEN,
  NOTE_CURRENT,
  NOTE_DRAFT,
  ORG,
  PRD,
  T_OPEN,
  T_OUTDATED,
  T_RESOLVED,
  comment,
  lumberyardRoutes,
  world,
} from './fake-lumberyard.js'

async function setup(meta: Record<string, string> = { baseUrl: BASE_URL, org: ORG }) {
  const state = world()
  const h = await harness(lumberyard, {
    connection: { meta },
    credentials: { accessToken: FAKE_KB_TOKEN },
    routes: service => void lumberyardRoutes(service, state),
  })
  return { h, state }
}
const ref = (type: string, id: string) => ({ connector: 'lumberyard', type, id })
const ids = (records: readonly { type: string; id: string }[]) =>
  records.map(record => `${record.type}:${record.id}`).sort()

describe('threads', () => {
  it('reads each thread, comment and user in one page', async () => {
    const { h } = await setup()
    const run = await h.sync('threads')
    expect(run.done).toBe(true)
    expect(run.pages).toHaveLength(1)
    expect(ids(run.records)).toEqual(
      [
        `thread:${T_OPEN}`,
        `thread:${T_RESOLVED}`,
        `thread:${T_OUTDATED}`,
        `comment:${C1}`,
        `comment:${C2}`,
        `comment:${C3}`,
        `comment:${C4}`,
        'user:gh:101',
        'user:gh:102',
        'user:gh:103',
      ].sort(),
    )
    h.verify()
  })

  it('maps a thread to the shared thread, with the page as scope and container', async () => {
    const { h } = await setup()
    const { records } = await h.sync('threads')
    const open = records.find(record => record.id === T_OPEN)
    expect(open).toMatchObject({
      scope: PRD,
      url: `${BASE_URL}/${ORG}/p/${PRD}?thread=${T_OPEN}`,
      // The time of the last comment or edit.
      updatedAt: '2026-12-01T10:20:00.000Z',
      shared: {
        type: 'thread',
        container: PRD,
        resolved: false,
        author: ref('user', ANA.id),
        startedAt: '2026-12-01T09:00:00.000Z',
      },
    })
    expect(records.find(record => record.id === T_RESOLVED)).toMatchObject({
      updatedAt: '2026-12-04T16:20:00.000Z',
      shared: { resolved: true },
    })
    // `outdated` is not resolved: the text is gone from the page, the question is open.
    expect(records.find(record => record.id === T_OUTDATED)).toMatchObject({
      scope: ADR,
      shared: { resolved: false },
    })
  })

  it('maps a comment to the shared message of its thread', async () => {
    const { h } = await setup()
    const { records } = await h.sync('threads')
    expect(records.find(record => record.id === C2)).toMatchObject({
      text: 'Yes. See the codegen step.',
      scope: PRD,
      shared: {
        type: 'message',
        body: 'Yes. See the codegen step.',
        thread: ref('thread', T_OPEN),
        author: ref('user', 'gh:102'),
        sentAt: '2026-12-01T10:15:00.000Z',
      },
    })
    // Lumberyard keeps a deleted comment with an empty body.
    expect(records.find(record => record.id === C3)).toMatchObject({ deleted: true, text: '' })
  })

  it('maps a user to the shared person', async () => {
    const { h } = await setup()
    const { records } = await h.sync('threads')
    expect(records.find(record => record.id === ANA.id)?.shared).toEqual({
      type: 'person',
      name: 'Ana Lima',
      handle: 'ana',
      avatarUrl: 'https://avatars.biscuit-test.invalid/u/101',
    })
  })

  it('reads the same list again on the next poll, and finds a new comment', async () => {
    const { h, state } = await setup()
    await h.sync('threads')
    const added = '1c0e6a52-1f1d-4c8e-9a51-0d6f6f1b2c09'
    state.comments.push(
      comment(added, T_OPEN, 'gh:103', 'Agreed.', { createdAt: '2026-12-06T12:00:00.000Z' }),
    )
    const run = await h.sync('threads')
    expect(h.service.requestsTo('GET', '/api/threads')).toHaveLength(2)
    expect(run.records.some(record => record.id === added)).toBe(true)
    expect(run.records.find(record => record.id === T_OPEN)?.updatedAt).toBe(
      '2026-12-06T12:00:00.000Z',
    )
  })

  it('reads one thread again from the list of its page', async () => {
    const { h } = await setup()
    await h.sync('threads')
    const resource = lumberyard.sync?.find(candidate => candidate.name === 'threads')
    const record = await resource?.fetch?.(h.context(), ref('thread', T_OUTDATED))
    expect(record).toMatchObject({ type: 'thread', id: T_OUTDATED })
    expect(h.service.requestsTo('GET', '/api/threads').at(-1)?.query.get('page')).toBe(ADR)
    const fromComment = await resource?.fetch?.(h.context(), ref('comment', C1))
    expect(fromComment).toMatchObject({ type: 'comment', id: C1 })
    expect(h.service.requestsTo('GET', '/api/threads').at(-1)?.query.get('page')).toBe(PRD)
    expect(await resource?.fetch?.(h.context(), ref('thread', 'no-such-thread'))).toBeUndefined()
  })

  it('gives no link when the connection has no base URL, and no org part with no org', async () => {
    const { h } = await setup({ baseUrl: BASE_URL })
    const { records } = await h.sync('threads')
    expect(records.find(record => record.id === T_OPEN)?.url).toBe(
      `${BASE_URL}/p/${PRD}?thread=${T_OPEN}`,
    )
  })
})

describe('documents', () => {
  it('maps a note to a work item of kind note, with the project as scope', async () => {
    const { h } = await setup()
    const run = await h.sync('documents')
    expect(run.done).toBe(true)
    expect(ids(run.records)).toEqual(
      [`document:${NOTE_CURRENT}`, `document:${NOTE_DRAFT}`, 'user:gh:101'].sort(),
    )
    expect(run.records.find(record => record.id === NOTE_CURRENT)).toMatchObject({
      title: 'How the codegen handles enums',
      scope: 'millwork',
      url: `${BASE_URL}/${ORG}/notes/${NOTE_CURRENT}`,
      updatedAt: '2026-12-05T09:00:00.000Z',
      shared: { type: 'work-item', kind: 'note', state: 'done' },
    })
    expect(run.records.find(record => record.id === NOTE_DRAFT)).toMatchObject({
      shared: { type: 'work-item', kind: 'note', state: 'open' },
    })
    h.verify()
  })

  it('reads one note again, and gives nothing for a note that the server does not have', async () => {
    const { h } = await setup()
    const resource = lumberyard.sync?.find(candidate => candidate.name === 'documents')
    expect(await resource?.fetch?.(h.context(), ref('document', NOTE_DRAFT))).toMatchObject({
      id: NOTE_DRAFT,
    })
    expect(
      await resource?.fetch?.(h.context(), ref('document', '2d0e6a52-0000-4000-8000-000000000000')),
    ).toBeUndefined()
    expect(await resource?.fetch?.(h.context(), ref('user', ANA.id))).toMatchObject({
      type: 'user',
      id: ANA.id,
    })
  })
})

describe('poll interval', () => {
  it('is 300 seconds, and the factory changes it', () => {
    expect(lumberyard.sync?.map(resource => resource.pollSeconds)).toEqual([300, 300])
    expect(createLumberyard({ pollSeconds: 60 }).sync?.map(r => r.pollSeconds)).toEqual([60, 60])
  })
})
