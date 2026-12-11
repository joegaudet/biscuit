// The actions of the connector. Each one reads. Lumberyard gives a server-side client no write:
// see `skipped.ts`.
import {
  restAction,
  type Action,
  type OperationManifest,
  type RestOperation,
} from '@biscuit-ts/core'
import { operations } from './.generated/index.js'

interface Override {
  readonly title: string
  readonly description: string
}

/** The reviewed texts of the generated actions. */
export const OVERRIDES: Readonly<Record<string, Override>> = {
  'lumberyard.threads.list': {
    title: 'List the comment threads',
    description:
      'Lists the comment threads on the pages of the knowledge base. `data` holds the threads. ' +
      '`included` holds their comments and users. Filter with `page` (a page id) and `state` ' +
      '(open, resolved or outdated). The route has no pages: it returns each thread that matches.',
  },
  'lumberyard.documents.list': {
    title: 'List the notes',
    description:
      'Lists the notes (documents that people write in Lumberyard), newest change first, with their owners in `included`. ' +
      'A note has a title, a project, a status and the state of its publish. The text of a note is not in the answer.',
  },
}

function isRest(operation: OperationManifest): operation is RestOperation {
  return operation.kind === 'rest'
}

/** The operations of `contract/openapi.json` that an agent token can call, reviewed. */
export const reviewed: readonly RestOperation[] = operations.filter(isRest).map(operation => {
  const override = OVERRIDES[operation.name]
  return override ? { ...operation, ...override, generated: false } : operation
})

/**
 * Hand-written: these two routes are in the route table of `server/src/app.ts` and not in
 * `contract/openapi.json`.
 */
export const handWritten: readonly RestOperation[] = [
  {
    kind: 'rest',
    name: 'lumberyard.documents.get',
    connector: 'lumberyard',
    title: 'Get a note',
    description:
      'Reads one note by its id (a UUID): the title, the project, the status and the state of its publish. ' +
      'When a pull request of the note is open, Lumberyard reads its state from GitHub first. ' +
      'The text of the note is not in the answer.',
    risk: 'read',
    operation: 'GET /api/documents/{id}',
    generated: false,
    method: 'GET',
    path: '/api/documents/{id}',
    params: { id: 'path' },
    input: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', format: 'uuid', description: 'The id of the note.' },
      },
    },
  },
  {
    kind: 'rest',
    name: 'lumberyard.index.get',
    connector: 'lumberyard',
    title: 'Get the index of the knowledge base',
    description:
      'Reads the index: each project and each page, with its id, title, kind, status, owner, summary, URL and sections. ' +
      'Use it to find the page of a thread. The index of the configured tenant is public: this route needs no token.',
    risk: 'read',
    operation: 'GET /api/index',
    generated: false,
    method: 'GET',
    path: '/api/index',
    params: {},
    input: { type: 'object', properties: {} },
  },
]

export const actions: readonly Action[] = [...reviewed, ...handWritten].map(operation =>
  restAction(operation),
)
