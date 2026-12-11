// Fixtures of the Notion tests.
//
// SOURCE: hand-made. No response here was recorded from the live Notion API. Each object
// follows the response type of `@notionhq/client` 5.35.0 that its comment names
// (/home/user/biscuit-schemas/notion/notion-sdk-js/api-endpoints). The fake service checks the
// requests and the answers against the extracted schema where a test turns that on.

import { reply, type FakeService } from '@biscuit-ts/test-support'
import type {
  NotionBlock,
  NotionComment,
  NotionDatabase,
  NotionDataSource,
  NotionPage,
  NotionUser,
} from '../src/index.js'

export const WORKSPACE_ID = '5c6a2821-6bb1-4a7e-b6e1-c50111515c3d'
export const BOT_ID = '9188c6a5-7381-452f-b3dc-d4865aa89bdf'
export const ADA_ID = 'd40e767c-d7af-4b18-a86d-55c61f1e39a4'
export const DATABASE_ID = '2f26ee68-df30-4251-aad4-8ddc420cba3d'
export const DATA_SOURCE_ID = '248104cd-477e-80af-bc30-000bd28de8f9'
export const TASK_ID = '1429989f-e8ac-4eff-bc8f-57f56486db54'
export const DOC_ID = 'be633bf1-dfa0-436d-b259-571129a590e5'
export const OLD_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
export const DISCUSSION_ID = 'f1407351-36f5-4c49-a13c-49f8ba11776d'
export const COMMENT_ID = '94cc56ab-9f02-409d-9f99-1037e9fe502f'
export const REPLY_ID = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'

const text = (content: string, href: string | null = null) => ({
  type: 'text',
  text: { content, link: href ? { url: href } : null },
  annotations: {
    bold: false,
    italic: false,
    strikethrough: false,
    underline: false,
    code: false,
    color: 'default',
  },
  plain_text: content,
  href,
})

const stamp = { object: 'user' as const, id: ADA_ID }

/** `UserObjectResponse`, a person. */
export const ada: NotionUser = {
  object: 'user',
  id: ADA_ID,
  type: 'person',
  name: 'Ada Lovelace',
  avatar_url: 'https://example.test/ada.png',
  person: { email: 'ada@example.test' },
}

/** `UserObjectResponse`, the bot of the integration, with `BotInfoResponse`. */
export const bot: NotionUser = {
  object: 'user',
  id: BOT_ID,
  type: 'bot',
  name: 'Biscuit',
  avatar_url: null,
  bot: {
    owner: { type: 'workspace', workspace: true },
    workspace_id: WORKSPACE_ID,
    workspace_limits: { max_file_upload_size_in_bytes: 5_368_709_120 },
    workspace_name: 'Acme',
  },
}

/** `DataSourceObjectResponse` with a status property and its three groups. */
export const dataSource: NotionDataSource = {
  object: 'data_source',
  id: DATA_SOURCE_ID,
  title: [text('Tasks')],
  description: [text('The work of the team')],
  parent: { type: 'database_id', database_id: DATABASE_ID },
  database_parent: { type: 'workspace', workspace: true },
  in_trash: false,
  archived: false,
  created_time: '2026-10-01T09:00:00.000Z',
  last_edited_time: '2026-12-01T09:00:00.000Z',
  url: `https://www.notion.so/${DATA_SOURCE_ID.replaceAll('-', '')}`,
  properties: {
    Name: { id: 'title', name: 'Name', type: 'title' },
    Status: {
      id: 'st%40t',
      name: 'Status',
      type: 'status',
      status: {
        options: [
          { id: 'opt-todo', name: 'Not started' },
          { id: 'opt-doing', name: 'Doing' },
          { id: 'opt-done', name: 'Shipped' },
        ],
        groups: [
          { id: 'g1', name: 'To-do', option_ids: ['opt-todo'] },
          { id: 'g2', name: 'In progress', option_ids: ['opt-doing'] },
          { id: 'g3', name: 'Complete', option_ids: ['opt-done'] },
        ],
      },
    },
    Ticket: { id: 'tick', name: 'Ticket', type: 'unique_id' },
  },
} as NotionDataSource

/** `DatabaseObjectResponse`. */
export const database: NotionDatabase = {
  object: 'database',
  id: DATABASE_ID,
  title: [text('Tasks')],
  description: [],
  parent: { type: 'workspace', workspace: true },
  in_trash: false,
  archived: false,
  created_time: '2026-10-01T09:00:00.000Z',
  last_edited_time: '2026-12-01T09:00:00.000Z',
  data_sources: [{ id: DATA_SOURCE_ID, name: 'Tasks' }],
  url: `https://www.notion.so/${DATABASE_ID.replaceAll('-', '')}`,
} as NotionDatabase

function page(id: string, edited: string, extra: Partial<NotionPage>): NotionPage {
  return {
    object: 'page',
    id,
    created_time: '2026-11-01T10:00:00.000Z',
    last_edited_time: edited,
    in_trash: false,
    archived: false,
    url: `https://www.notion.so/${id.replaceAll('-', '')}`,
    parent: { type: 'workspace', workspace: true },
    properties: {},
    created_by: stamp,
    last_edited_by: stamp,
    ...extra,
  }
}

/** `PageObjectResponse`: a row of the data source, with a status in the group In progress. */
export const task = page(TASK_ID, '2026-12-10T12:00:00.000Z', {
  parent: { type: 'data_source_id', data_source_id: DATA_SOURCE_ID, database_id: DATABASE_ID },
  properties: {
    Name: { id: 'title', type: 'title', title: [text('Ship the connector')] },
    Status: {
      id: 'st%40t',
      type: 'status',
      status: { id: 'opt-doing', name: 'Doing', color: 'blue' },
    },
    Ticket: { id: 'tick', type: 'unique_id', unique_id: { prefix: 'ENG', number: 42 } },
    Notes: { id: 'note', type: 'rich_text', rich_text: [text('See the plan')] },
  },
})

/** `PageObjectResponse`: a plain page at the top of the workspace. */
export const doc = page(DOC_ID, '2026-12-09T08:30:00.000Z', {
  properties: { title: { id: 'title', type: 'title', title: [text('Launch plan')] } },
})

/** `PageObjectResponse`: a page that changed long ago. */
export const oldPage = page(OLD_ID, '2025-01-05T08:30:00.000Z', {
  parent: { type: 'page_id', page_id: DOC_ID },
  properties: { title: { id: 'title', type: 'title', title: [text('Old notes')] } },
})

function block(id: string, type: string, inner: object, hasChildren = false): NotionBlock {
  return {
    object: 'block',
    id,
    type,
    has_children: hasChildren,
    in_trash: false,
    [type]: inner,
  }
}

export const TOGGLE_ID = '3c3d5f0e-9d1a-4e0b-8a55-0f4f2c1c7b10'
const CHILD_PAGE_BLOCK = '4d4e6f1f-0e2b-4f1c-9b66-1a5a3d2d8c21'

/** `BlockObjectResponse` lists, by the id of the parent block. */
export const blocks: Readonly<Record<string, readonly NotionBlock[]>> = {
  [TASK_ID]: [
    block('b0000000-0000-4000-8000-000000000001', 'heading_1', { rich_text: [text('Goal')] }),
    block('b0000000-0000-4000-8000-000000000002', 'paragraph', {
      rich_text: [
        text('Read '),
        text('the plan', `https://www.notion.so/Launch-plan-${DOC_ID.replaceAll('-', '')}`),
      ],
    }),
    block(TOGGLE_ID, 'toggle', { rich_text: [text('Details')] }, true),
    block(CHILD_PAGE_BLOCK, 'child_page', { title: 'A child page' }, true),
  ],
  [TOGGLE_ID]: [
    block('b0000000-0000-4000-8000-000000000003', 'to_do', {
      rich_text: [text('Write the tests')],
      checked: false,
    }),
  ],
  [DOC_ID]: [
    block('b0000000-0000-4000-8000-000000000004', 'paragraph', {
      rich_text: [text('We launch in May.')],
    }),
  ],
  [OLD_ID]: [],
}

/** `CommentObjectResponse`: a comment on the task and one reply. */
export const comment: NotionComment = {
  object: 'comment',
  id: COMMENT_ID,
  parent: { type: 'page_id', page_id: TASK_ID },
  discussion_id: DISCUSSION_ID,
  created_time: '2026-12-10T12:05:00.000Z',
  last_edited_time: '2026-12-10T12:05:00.000Z',
  created_by: stamp,
  rich_text: [text('Is this ready?')],
}
export const commentReply: NotionComment = {
  ...comment,
  id: REPLY_ID,
  created_time: '2026-12-10T12:09:00.000Z',
  last_edited_time: '2026-12-10T12:09:00.000Z',
  created_by: { object: 'user', id: BOT_ID },
  rich_text: [text('Yes.')],
}

export interface World {
  pages: NotionPage[]
  dataSources: NotionDataSource[]
  databases: NotionDatabase[]
  blocks: Record<string, readonly NotionBlock[]>
  comments: Record<string, NotionComment[]>
  users: NotionUser[]
  /** `true`: `GET /comments` answers 403, as with no comment capability. */
  commentsForbidden?: boolean
}

export function world(): World {
  return {
    pages: [task, doc, oldPage],
    dataSources: [dataSource],
    databases: [database],
    blocks: { ...blocks },
    comments: { [TASK_ID]: [comment, commentReply] },
    users: [ada, bot],
  }
}

/** A list answer with the cursor pagination of Notion. The cursor is the next index. */
function paged<T>(items: readonly T[], cursor: string | null, size: number, extra: object): object {
  const start = cursor ? Number(cursor.replace('cursor-', '')) : 0
  const end = start + size
  return {
    object: 'list',
    results: items.slice(start, end),
    next_cursor: end < items.length ? `cursor-${end}` : null,
    has_more: end < items.length,
    ...extra,
  }
}

const notFound = () =>
  reply(
    { object: 'error', status: 404, code: 'object_not_found', message: 'Not found' },
    { status: 404 },
  )

/**
 * Routes of a small fake Notion. The answers have the shapes of the SDK response types.
 * `prefix` goes before each path, for a fake service whose base URL has no `/v1`.
 */
export function notionRoutes(service: FakeService, data: World, prefix = ''): void {
  service.on('POST', `${prefix}/search`, request => {
    const body = (request.body ?? {}) as {
      filter?: { value?: string }
      page_size?: number
      start_cursor?: string
    }
    const all = body.filter?.value === 'data_source' ? data.dataSources : data.pages
    const sorted = [...all].sort((a, b) => b.last_edited_time.localeCompare(a.last_edited_time))
    return paged(sorted, body.start_cursor ?? null, body.page_size ?? 100, {
      type: 'page_or_data_source',
      page_or_data_source: {},
    })
  })
  service.on('GET', `${prefix}/blocks/{block_id}/children`, request =>
    paged(
      data.blocks[request.params['block_id']!] ?? [],
      request.query.get('start_cursor'),
      Number(request.query.get('page_size') ?? 100),
      { type: 'block', block: {} },
    ),
  )
  service.on('GET', `${prefix}/comments`, request => {
    if (data.commentsForbidden) {
      return reply(
        { object: 'error', status: 403, code: 'restricted_resource', message: 'No capability' },
        { status: 403 },
      )
    }
    return paged(
      data.comments[request.query.get('block_id') ?? ''] ?? [],
      request.query.get('start_cursor'),
      Number(request.query.get('page_size') ?? 100),
      { type: 'comment', comment: {} },
    )
  })
  service.on('GET', `${prefix}/comments/{comment_id}`, request => {
    const found = Object.values(data.comments)
      .flat()
      .find(item => item.id === request.params['comment_id'])
    return found ?? notFound()
  })
  service.on('GET', `${prefix}/pages/{page_id}`, request => {
    return data.pages.find(item => item.id === request.params['page_id']) ?? notFound()
  })
  service.on('GET', `${prefix}/data_sources/{data_source_id}`, request => {
    return data.dataSources.find(item => item.id === request.params['data_source_id']) ?? notFound()
  })
  service.on('GET', `${prefix}/databases/{database_id}`, request => {
    return data.databases.find(item => item.id === request.params['database_id']) ?? notFound()
  })
  service.on('GET', `${prefix}/users`, request =>
    paged(
      data.users,
      request.query.get('start_cursor'),
      Number(request.query.get('page_size') ?? 100),
      {
        type: 'user',
        user: {},
      },
    ),
  )
  service.on('GET', `${prefix}/users/{user_id}`, request => {
    return data.users.find(item => item.id === request.params['user_id']) ?? notFound()
  })
  // The route that was added last wins.
  service.on('GET', `${prefix}/users/me`, () => bot)
}

/** The connection of the tests: an install of the fake workspace. */
export const connection = { account: WORKSPACE_ID, kind: 'install' as const }

/** A webhook event body (`BaseWebhookPayload` and one event type of `api-endpoints/webhooks.ts`). */
export function event(type: string, entity: { id: string; type: string }, data: object = {}) {
  return {
    id: `evt-${type}-${entity.id}`,
    timestamp: '2026-12-11T10:00:00.000Z',
    workspace_id: WORKSPACE_ID,
    workspace_name: 'Acme',
    subscription_id: '6d2b4c8e-1f3a-4b5c-9d7e-8f9a0b1c2d3e',
    integration_id: '7e3c5d9f-2a4b-4c6d-8e8f-9a0b1c2d3e4f',
    authors: [{ id: ADA_ID, type: 'person' }],
    attempt_number: 1,
    api_version: '2025-09-03',
    type,
    entity,
    data,
  }
}
