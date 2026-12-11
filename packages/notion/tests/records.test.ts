import { describe, expect, it } from 'vitest'
import {
  blockText,
  commentRecord,
  databaseRecord,
  dataSourceRecord,
  discussionRecord,
  normalizeId,
  pageRecord,
  pageTitle,
  propertyText,
  scopeOf,
  taskRecord,
  userRecord,
  workItemOf,
  type NotionPage,
} from '../src/index.js'
import {
  ADA_ID,
  ada,
  blocks,
  bot,
  BOT_ID,
  comment,
  commentReply,
  COMMENT_ID,
  database,
  DATABASE_ID,
  dataSource,
  DATA_SOURCE_ID,
  DISCUSSION_ID,
  doc,
  DOC_ID,
  oldPage,
  task,
  TASK_ID,
} from './fixtures.js'

const user = (id: string) => ({ connector: 'notion', type: 'user', id })

describe('ids', () => {
  it('gives the dashed form of both forms', () => {
    expect(normalizeId('1429989FE8AC4EFFBC8F57F56486DB54')).toBe(TASK_ID)
    expect(normalizeId(TASK_ID)).toBe(TASK_ID)
    expect(normalizeId('not-an-id')).toBeUndefined()
  })
})

describe('pages', () => {
  it('maps a page to a record with its title, text, URL, time and scope', () => {
    const record = pageRecord(doc, { content: 'We launch in May.' })
    expect(record).toMatchObject({
      connector: 'notion',
      type: 'page',
      id: DOC_ID,
      title: 'Launch plan',
      text: 'Launch plan\n\nWe launch in May.',
      url: `https://www.notion.so/${DOC_ID.replaceAll('-', '')}`,
      updatedAt: '2026-12-09T08:30:00.000Z',
      scope: 'workspace',
    })
    expect(record.shared).toBeUndefined()
    expect(record.deleted).toBeUndefined()
    expect(record.data).toBe(doc)
  })

  it('puts the simple properties in the text and bounds it', () => {
    const record = pageRecord(task, { content: 'x'.repeat(100), maxTextLength: 80 })
    expect(record.text).toHaveLength(80)
    expect(record.text).toContain(
      'Ship the connector\n\nStatus: Doing\nTicket: ENG-42\nNotes: See the plan',
    )
    expect(pageTitle(task)).toBe('Ship the connector')
    expect(
      propertyText({ type: 'multi_select', multi_select: [{ name: 'a' }, { name: 'b' }] }),
    ).toBe('a, b')
    expect(propertyText({ type: 'date', date: { start: '2026-01-01', end: '2026-01-03' } })).toBe(
      '2026-01-01 → 2026-01-03',
    )
    expect(propertyText({ type: 'relation', relation: [] })).toBeUndefined()
  })

  it('uses the parent as the scope: the database, the page, or the workspace', () => {
    expect(pageRecord(task).scope).toBe(DATABASE_ID)
    expect(pageRecord(oldPage).scope).toBe(DOC_ID)
    expect(scopeOf({ type: 'block_id', block_id: 'B1' })).toBe('B1')
    expect(scopeOf(undefined)).toBe('workspace')
  })

  it('marks a page in the trash as deleted, with both names of the flag', () => {
    expect(pageRecord({ ...doc, in_trash: true }).deleted).toBe(true)
    const legacy = { ...doc, archived: true } as NotionPage
    delete (legacy as { in_trash?: boolean }).in_trash
    expect(pageRecord(legacy).deleted).toBe(true)
  })
})

describe('work items', () => {
  it('maps a status page to a work item through the status group of its data source', () => {
    expect(workItemOf(task, dataSource)).toEqual({
      type: 'work-item',
      title: 'Ship the connector',
      state: 'in-progress',
      stateLabel: 'Doing',
      kind: 'page',
      key: 'ENG-42',
      author: user(ADA_ID),
      createdAt: '2026-11-01T10:00:00.000Z',
    })
    const withStatus = (id: string, name: string): NotionPage => ({
      ...task,
      properties: {
        ...task.properties,
        Status: { id: 'st%40t', type: 'status', status: { id, name } },
      },
    })
    expect(workItemOf(withStatus('opt-todo', 'Not started'), dataSource)?.state).toBe('open')
    expect(workItemOf(withStatus('opt-done', 'Shipped'), dataSource)?.state).toBe('done')
  })

  it('gives no work item when the group is not known', () => {
    // No data source: the page has the option and not its group.
    expect(workItemOf(task, undefined)).toBeUndefined()
    // No status property.
    expect(workItemOf(doc, dataSource)).toBeUndefined()
    // An option that no group holds.
    const odd: NotionPage = {
      ...task,
      properties: { Status: { id: 'st%40t', type: 'status', status: { id: 'opt-x', name: 'X' } } },
    }
    expect(workItemOf(odd, dataSource)).toBeUndefined()
    // A status with no value.
    const empty: NotionPage = {
      ...task,
      properties: { Status: { id: 'st%40t', type: 'status', status: null } },
    }
    expect(workItemOf(empty, dataSource)).toBeUndefined()
  })

  it('makes a task record next to the page record, with the same id', () => {
    const record = taskRecord(task, { dataSource, content: 'Goal' })!
    expect(record).toMatchObject({
      type: 'task',
      id: TASK_ID,
      title: 'Ship the connector',
      scope: DATABASE_ID,
      data: { page_id: TASK_ID, data_source_id: DATA_SOURCE_ID, status: { id: 'opt-doing' } },
      shared: { type: 'work-item', state: 'in-progress' },
    })
    expect(record.text).toContain('Goal')
    expect(pageRecord(task, { dataSource }).shared).toBeUndefined()
    expect(taskRecord(doc, { dataSource })).toBeUndefined()
    expect(taskRecord({ ...task, in_trash: true }, { dataSource })).toBeUndefined()
  })
})

describe('blocks', () => {
  it('reads the plain text and the links of a block', () => {
    const [heading, paragraph, , child] = blocks[TASK_ID]!
    expect(blockText(heading!)).toBe('Goal')
    expect(blockText(paragraph!)).toBe(
      `Read the plan https://www.notion.so/Launch-plan-${DOC_ID.replaceAll('-', '')}`,
    )
    expect(blockText(child!)).toBe('A child page')
    const row = {
      object: 'block' as const,
      id: 'r',
      type: 'table_row',
      table_row: { cells: [[{ plain_text: 'a' }], [{ plain_text: 'b' }]] },
    }
    expect(blockText(row)).toBe('a | b')
    expect(blockText({ object: 'block', id: 'd', type: 'divider', divider: {} })).toBe('')
  })
})

describe('databases and data sources', () => {
  it('maps them with the parent as the scope and no shared type', () => {
    expect(dataSourceRecord(dataSource)).toMatchObject({
      type: 'data_source',
      id: DATA_SOURCE_ID,
      title: 'Tasks',
      scope: DATABASE_ID,
      text: 'Tasks\nThe work of the team\nName (title), Status (status), Ticket (unique_id)',
    })
    expect(databaseRecord(database)).toMatchObject({
      type: 'database',
      id: DATABASE_ID,
      title: 'Tasks',
      scope: 'workspace',
      updatedAt: '2026-12-01T09:00:00.000Z',
    })
    expect(dataSourceRecord(dataSource).shared).toBeUndefined()
  })
})

describe('comments and users', () => {
  it('maps a comment to a message in the thread of its discussion', () => {
    const record = commentRecord(comment, { pageId: TASK_ID, scope: DATABASE_ID })
    expect(record).toMatchObject({
      type: 'comment',
      id: COMMENT_ID,
      text: 'Is this ready?',
      scope: DATABASE_ID,
      updatedAt: '2026-12-10T12:05:00.000Z',
      shared: {
        type: 'message',
        body: 'Is this ready?',
        author: user(ADA_ID),
        thread: { connector: 'notion', type: 'discussion', id: DISCUSSION_ID },
        sentAt: '2026-12-10T12:05:00.000Z',
      },
    })
    expect(commentRecord({ ...comment, rich_text: [] }).text).toBe('(no text)')
  })

  it('makes a thread from the comments of one discussion', () => {
    const record = discussionRecord([commentReply, comment], { scope: DATABASE_ID })!
    expect(record).toMatchObject({
      type: 'discussion',
      id: DISCUSSION_ID,
      title: 'Is this ready?',
      updatedAt: '2026-12-10T12:09:00.000Z',
      scope: DATABASE_ID,
      shared: {
        type: 'thread',
        container: TASK_ID,
        author: user(ADA_ID),
        startedAt: '2026-12-10T12:05:00.000Z',
      },
    })
    expect(discussionRecord([])).toBeUndefined()
  })

  it('maps a user to a person', () => {
    expect(userRecord(ada)).toMatchObject({
      type: 'user',
      id: ADA_ID,
      title: 'Ada Lovelace',
      scope: 'workspace',
      shared: {
        type: 'person',
        name: 'Ada Lovelace',
        email: 'ada@example.test',
        avatarUrl: 'https://example.test/ada.png',
      },
    })
    expect(userRecord(bot).shared).toEqual({ type: 'person', name: 'Biscuit', bot: true })
    expect(userRecord({ object: 'user', id: BOT_ID, name: null }).shared).toMatchObject({
      name: BOT_ID,
    })
  })
})
