// A whole connector for a made-up service, "Acme". It has a token auth, two actions,
// one sync resource, a webhook and a reference.
import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  BiscuitError,
  defineAction,
  defineConnector,
  restAction,
  type Change,
  type Json,
  type MirrorRecord,
  type SyncContext,
} from '@biscuit-ts/core'

interface AcmeIssue {
  id: string
  title: string
  body: string
  state: 'open' | 'closed'
  updated_at: string
}

// The mapping is a pure function: the native record, and its shared type.
export function issueRecord(issue: AcmeIssue): MirrorRecord {
  return {
    connector: 'acme',
    type: 'issue',
    id: issue.id,
    data: issue as unknown as Json,
    url: `https://acme.test/issues/${issue.id}`,
    title: issue.title,
    text: `${issue.title}\n${issue.body}`, // for search and for the link pass
    updatedAt: issue.updated_at,
    scope: 'acme', // the container that decides who can see the record
    shared: {
      type: 'work-item',
      kind: 'issue',
      title: issue.title,
      body: issue.body,
      state: issue.state === 'open' ? 'open' : 'done',
    },
  }
}

// A hand-written action: a name, a risk label, a JSON Schema input and `run`.
const getIssue = defineAction({
  name: 'acme.issues.get',
  connector: 'acme',
  title: 'Get an issue',
  description: 'Reads one issue of Acme by its id.',
  risk: 'read',
  input: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  async run(context, input: { id: string }) {
    const response = await context.http.request<AcmeIssue>({
      url: `/issues/${encodeURIComponent(input.id)}`,
    })
    return response.data
  },
})

// A data action: the shape that codegen writes for each operation of a schema.
const createIssue = restAction({
  kind: 'rest',
  name: 'acme.issues.create',
  connector: 'acme',
  title: 'Create an issue',
  description: 'Creates an issue in Acme. Each member of the workspace sees it.',
  risk: 'write', // a new issue is a `write`; a comment or a message is `public`
  method: 'POST',
  path: '/issues',
  operation: 'POST /issues', // the id of the parity check
  params: {}, // each input key with no entry goes in the JSON body
  input: {
    type: 'object',
    required: ['title'],
    properties: { title: { type: 'string' }, body: { type: 'string' } },
  },
})

async function pullIssues(context: SyncContext, cursor: string | undefined) {
  const response = await context.http.request<{
    items: AcmeIssue[]
    next_cursor: string | null
    has_more: boolean
  }>({ url: '/issues', query: { cursor, limit: 2 } })
  const page = response.data
  const changes: Change[] = page.items.map(issue => ({ op: 'upsert', record: issueRecord(issue) }))
  return { changes, cursor: page.next_cursor ?? undefined, done: !page.has_more }
}

export const acme = defineConnector({
  id: 'acme',
  name: 'Acme',
  baseUrl: 'https://api.acme.test/v1',
  auth: [
    {
      type: 'token',
      kind: 'install',
      label: 'API key',
      secrets: [],
      // Checks the token and says which account it belongs to.
      async identify(context, credentials) {
        const response = await context.fetch('https://api.acme.test/v1/me', {
          headers: { authorization: `Bearer ${credentials.accessToken}` },
        })
        if (!response.ok) throw new BiscuitError('NEEDS_REAUTH', 'Acme refused the API key.')
        const me = (await response.json()) as { workspace: string; name: string }
        return { account: me.workspace, accountLabel: me.name }
      },
    },
  ],
  actions: [getIssue, createIssue],
  types: [{ name: 'issue', title: 'Issue', shared: 'work-item' }],
  sync: [
    {
      name: 'issues',
      types: ['issue'],
      pollSeconds: 300,
      pull: pullIssues,
      // Reads one record again, for a `refetch` change.
      async fetch(context, ref) {
        const response = await context.http.request<AcmeIssue>({ url: `/issues/${ref.id}` })
        return issueRecord(response.data)
      },
    },
  ],
  webhooks: {
    // Nothing is applied before `verify` accepts the request.
    async verify(request, context) {
      const secret = await context.secret('webhookSecret')
      const expected = `sha256=${createHmac('sha256', secret).update(request.rawBody).digest('hex')}`
      const given = request.headers['x-hub-signature-256'] ?? ''
      const same =
        given.length === expected.length &&
        timingSafeEqual(Buffer.from(given), Buffer.from(expected))
      if (!same) throw new BiscuitError('WEBHOOK_SIGNATURE', 'The signature of Acme is wrong.')
    },
    deliveryId: request => request.headers['x-acme-delivery'],
    account: request => (JSON.parse(request.rawBody) as { workspace?: string }).workspace,
    async changes(request) {
      const event = JSON.parse(request.rawBody) as { issue: AcmeIssue }
      return [{ op: 'upsert', record: issueRecord(event.issue) }]
    },
  },
  // The link pass runs each pattern over the text of each record, of each connector.
  references: [
    {
      pattern: /https:\/\/acme\.test\/issues\/(\d+)/g,
      resolve: match => ({ connector: 'acme', type: 'issue', id: match[1]! }),
    },
  ],
})
