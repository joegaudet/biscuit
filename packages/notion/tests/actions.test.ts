import { inputIssues, paginate, type Action, type RestOperation } from '@biscuit-ts/core'
import { harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import {
  AVAILABILITY_NOTE,
  derived,
  notion,
  reviewed,
  riskOf,
  strippedKeys,
  UNVERIFIED_GROUPS,
} from '../src/index.js'
import { connection, DOC_ID, notionRoutes, TASK_ID, world } from './fixtures.js'

type Rest = Action & Partial<RestOperation>
const actions = notion.actions as readonly Rest[]
const byName = (name: string): Rest => {
  const action = actions.find(candidate => candidate.name === name)
  if (!action) throw new Error(`No action ${name}`)
  return action
}
const names = (risk: string): string[] =>
  actions.filter(action => action.risk === risk).map(action => action.name)

async function setup(settings?: Record<string, string>) {
  return harness(notion, {
    connection,
    ...(settings ? { settings } : {}),
    routes: service => notionRoutes(service, world()),
  })
}

describe('risk', () => {
  it('counts the actions of each risk', () => {
    expect(actions).toHaveLength(89)
    expect({
      read: names('read').length,
      write: names('write').length,
      destructive: names('destructive').length,
      public: names('public').length,
    }).toEqual({ read: 38, write: 37, destructive: 12, public: 2 })
  })

  it('labels each POST that only reads as read', () => {
    const readPosts = actions.filter(action => action.risk === 'read' && action.method !== 'GET')
    expect(readPosts.map(action => `${action.method} ${action.path}`).sort()).toEqual([
      'POST /agents/query',
      'POST /agents/{agent_id}/threads/query',
      'POST /blocks/meeting_notes/query',
      'POST /data_sources/{data_source_id}/query',
      'POST /search',
      'POST /sessions/query',
      'POST /sessions/{session_id}/events/query',
      'POST /threads/{thread_id}/messages/query',
    ])
    // It stores a query, so it is a write.
    expect(byName('notion.views.createQuery').risk).toBe('write')
  })

  it('labels a comment public and each delete, trash, archive and erase destructive', () => {
    expect(names('public')).toEqual(['notion.comments.create', 'notion.comments.update'])
    expect(names('destructive').sort()).toEqual([
      'notion.agents.batch',
      'notion.agents.delete',
      'notion.agents.deleteExternalAgentStubVault',
      'notion.blocks.delete',
      'notion.comments.delete',
      'notion.dataSources.trash',
      'notion.databases.trash',
      'notion.pages.archive',
      'notion.pages.eraseContent',
      'notion.pages.trash',
      'notion.views.delete',
      'notion.views.deleteQuery',
    ])
  })

  it('follows the rule for each action that has a method', () => {
    const fixed = new Set(derived.map(spec => spec.name))
    for (const action of actions) {
      if (fixed.has(action.name) || !action.method || !action.path) continue
      expect(action.risk, action.name).toBe(riskOf({ method: action.method, path: action.path }))
      if (action.method === 'GET') expect(action.risk, action.name).toBe('read')
      if (action.method === 'DELETE') expect(action.risk, action.name).toBe('destructive')
    }
  })

  it('keeps the trash, archive and erase keys out of the update actions', () => {
    for (const [name, keys] of Object.entries(strippedKeys)) {
      const action = byName(name)
      expect(action.risk).toBe('write')
      const properties = action.input['properties'] as Record<string, unknown>
      for (const key of keys) {
        expect(properties[key], `${name}.${key}`).toBeUndefined()
        expect(action.params?.[key]).toBeUndefined()
      }
    }
    const issues = inputIssues(byName('notion.pages.update'), { page_id: TASK_ID, in_trash: true })
    expect(issues.map(issue => issue.path)).toContain('/in_trash')
  })
})

describe('reviewed actions', () => {
  it('have a reviewed text and are not marked as generated', () => {
    expect(Object.keys(reviewed).length).toBeGreaterThanOrEqual(30)
    for (const [name, review] of Object.entries(reviewed)) {
      const action = byName(name)
      expect(action.generated, name).toBe(false)
      expect(action.title).toBe(review.title)
      expect(action.description).toBe(review.description)
      expect(action.description.length, name).toBeGreaterThan(25)
    }
    expect(actions.filter(action => action.generated === false)).toHaveLength(
      Object.keys(reviewed).length + derived.length + 2,
    )
  })

  it('page the lists with start_cursor and next_cursor', () => {
    const cursor = {
      style: 'cursor',
      cursorParam: 'start_cursor',
      nextPath: 'next_cursor',
      itemsPath: 'results',
      hasMorePath: 'has_more',
    }
    for (const name of [
      'notion.search.search',
      'notion.blocks.listChildren',
      'notion.comments.list',
      'notion.dataSources.query',
      'notion.users.list',
      'notion.pages.getProperty',
    ]) {
      expect(byName(name).pagination, name).toEqual(cursor)
    }
    // `after` is a block id, not a cursor. No write has pages.
    expect(byName('notion.blocks.appendChildren').pagination).toBeUndefined()
    expect(actions.filter(action => action.risk !== 'read' && action.pagination)).toEqual([])
  })

  it('say when an endpoint group may not be available', () => {
    for (const action of actions) {
      const group = action.name.split('.')[1]!
      const marked = action.description.includes(AVAILABILITY_NOTE)
      expect(marked, action.name).toBe(UNVERIFIED_GROUPS.includes(group))
    }
    expect(actions.filter(action => action.description.includes(AVAILABILITY_NOTE))).toHaveLength(
      43,
    )
  })

  it('take no API version and no credential as input', () => {
    for (const action of actions) {
      const keys = Object.keys((action.input['properties'] ?? {}) as object).map(key =>
        key.toLowerCase(),
      )
      expect(keys, action.name).not.toContain('notion-version')
      expect(keys, action.name).not.toContain('authorization')
      expect(Object.values(action.params ?? {}), action.name).not.toContain('header')
    }
  })
})

describe('requests', () => {
  it('sends a search as a POST with the body keys and the default version', async () => {
    const h = await setup()
    const out = await h.run<{ results: { id: string }[] }>('notion.search.search', {
      query: 'plan',
      filter: { property: 'object', value: 'page' },
      filter_properties: ['title', 'Status'],
      page_size: 2,
    })
    expect(out.results.map(result => result.id)).toEqual([TASK_ID, DOC_ID])
    const [request] = h.service.requestsTo('POST', '/search')
    expect(request!.url.pathname).toBe('/v1/search')
    expect(request!.query.getAll('filter_properties')).toEqual(['title', 'Status'])
    expect(request!.body).toEqual({
      query: 'plan',
      filter: { property: 'object', value: 'page' },
      page_size: 2,
    })
    expect(request!.headers.get('notion-version')).toBe('2025-09-03')
    expect(request!.headers.get('authorization')).toMatch(/^Bearer /)
    h.verify()
  })

  it('lets the setting notionVersion replace the version header', async () => {
    const h = await setup({ notionVersion: '2026-03-11' })
    await h.run('notion.pages.get', { page_id: TASK_ID })
    await h.run('notion.pages.restore', { page_id: TASK_ID }).catch(() => undefined)
    const [request] = h.service.requestsTo('GET', '/pages/{page_id}')
    expect(request!.headers.get('notion-version')).toBe('2026-03-11')
  })

  it('follows the pages of a list', async () => {
    const h = await setup()
    const pages: unknown[] = []
    const action = h.biscuit.action('notion.blocks.listChildren')
    for await (const page of paginate(action as never, h.context(), {
      block_id: TASK_ID,
      page_size: 3,
    })) {
      pages.push(page)
    }
    expect(pages).toHaveLength(2)
    const requests = h.service.requestsTo('GET', '/blocks/{block_id}/children')
    expect(requests.map(request => request.query.get('start_cursor'))).toEqual([null, 'cursor-3'])
  })

  it('posts a comment as a public write', async () => {
    const h = await harness(notion, {
      connection,
      routes: service =>
        service.on('POST', '/comments', request => ({
          object: 'comment',
          ...(request.body as object),
        })),
    })
    const action = h.biscuit.action('notion.comments.create')
    expect(action.risk).toBe('public')
    expect(inputIssues(action, { markdown: 'Hi' }).length).toBeGreaterThan(0)
    await h.run('notion.comments.create', { parent: { page_id: TASK_ID }, markdown: 'Looks good.' })
    const [request] = h.service.requestsTo('POST', '/comments')
    expect(request!.body).toEqual({ parent: { page_id: TASK_ID }, markdown: 'Looks good.' })
  })

  it('sends the fixed body of a trash action, whatever the input says', async () => {
    const h = await harness(notion, {
      connection,
      routes: service =>
        service.on('PATCH', '/pages/{page_id}', () => ({ object: 'page', id: TASK_ID })),
    })
    expect(h.biscuit.action('notion.pages.trash').risk).toBe('destructive')
    await h.run('notion.pages.trash', { page_id: TASK_ID })
    await h.run('notion.pages.restore', { page_id: TASK_ID })
    await h.run('notion.pages.eraseContent', { page_id: TASK_ID })
    const bodies = h.service.requestsTo('PATCH', '/pages/{page_id}').map(request => request.body)
    expect(bodies).toEqual([{ in_trash: true }, { in_trash: false }, { erase_content: true }])
    // An extra key is refused by the input schema, so it cannot change the body.
    const trash = h.biscuit.action('notion.pages.trash')
    expect(inputIssues(trash, { page_id: TASK_ID, in_trash: false }).length).toBeGreaterThan(0)
    const direct = notion.actions.find(action => action.name === 'notion.pages.restore')!
    await direct.run(h.context(), { page_id: TASK_ID, in_trash: true, properties: {} })
    expect(h.service.requestsTo('PATCH', '/pages/{page_id}').at(-1)!.body).toEqual({
      in_trash: false,
    })
  })

  it('sends a file upload as multipart form data', async () => {
    const h = await harness(notion, {
      connection,
      routes: service =>
        service.on('POST', '/file_uploads/{file_upload_id}/send', () => ({
          object: 'file_upload',
          status: 'uploaded',
        })),
    })
    await h.run('notion.fileUploads.send', {
      file_upload_id: 'a3f9d3e2-1abc-42de-b904-badc0ffee000',
      file: {
        data: 'aGVsbG8=',
        encoding: 'base64',
        filename: 'hello.txt',
        content_type: 'text/plain',
      },
      part_number: '1',
    })
    const [request] = h.service.requestsTo('POST', '/file_uploads/{file_upload_id}/send')
    expect(request!.form).toBeInstanceOf(FormData)
    const file = request!.form!.get('file') as File
    expect(file.name).toBe('hello.txt')
    expect(await file.text()).toBe('hello')
    expect(request!.form!.get('part_number')).toBe('1')
    const send = h.biscuit.action('notion.fileUploads.send')
    expect(send.operation).toBe('POST /file_uploads/{file_upload_id}/send')
    expect(inputIssues(send, { file_upload_id: 'x' }).length).toBeGreaterThan(0)
  })
})
