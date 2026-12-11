// A whole Biscuit in the page: the real runtime, the real connectors, the real web handler and
// the real client. Only the services are fake.
//
//   Ember addon → createClient → fetch (in the page) → createHandler → createBiscuit
//                                                         → GitHub and Slack connectors
//                                                         → fakeService (GitHub), fakeService (Slack)
//
// Nothing here calls the network.
import { createBiscuit, memoryStore } from '@biscuit-ts/core'
import type { Approval, Biscuit, Caller, Connection, Policy } from '@biscuit-ts/core'
import { githubConnector, pullRecord } from '@biscuit-ts/github/base'
import { messageRecord, slack } from '@biscuit-ts/slack'
import { createHandler } from '@biscuit-ts/server'
import { createClient } from '@biscuit-ts/server/client'
import type { BiscuitClient } from '@biscuit-ts/server/client'
import { fakeService } from '@biscuit-ts/test-support'
import type { FakeService } from '@biscuit-ts/test-support'
import {
  CHANNEL,
  WORKSPACE_URL,
  githubUser,
  pullRequest,
  slackAuthTest,
  slackMessage,
} from './fixtures'

/** The URL of the in-page API. No request leaves the page: `.invalid` never resolves. */
export const API_URL = 'https://biscuit.invalid/biscuit'

/** The policy of the demo host app: a public write waits for a person. */
export const demoPolicy: Policy = {
  approveWrite: ({ action }) => {
    if (action.risk === 'write') return { decision: 'run' }
    if (action.risk === 'public') return { decision: 'ask', reason: 'Other people see this.' }
    return { decision: 'refuse', reason: 'An agent does not delete.' }
  },
  // One tenant and one visitor: the visitor sees each record of the tenant.
  filterQuery: () => ({}),
}

export interface Backend {
  readonly biscuit: Biscuit
  /** The visitor of the page. The host app sets the caller, never a tool input. */
  readonly caller: Caller
  readonly github: FakeService
  readonly slack: FakeService
  /** The in-page API: the Fetch handler of `@biscuit-ts/server`, as a `fetch`. */
  readonly fetch: typeof fetch
  readonly client: BiscuitClient
  readonly connections: { readonly github: Connection; readonly slack: Connection }
  /** The messages that the fake Slack got through `chat.postMessage`. */
  readonly posted: { channel: string; text: string; ts: string }[]
}

export interface BackendOptions {
  /** `false`: connect the two services and seed nothing. Default `true`. */
  readonly seed?: boolean
}

/** Makes the runtime, connects the two fake services with a token and seeds the mirror. */
export async function createBackend(options: BackendOptions = {}): Promise<Backend> {
  const caller: Caller = { tenant: 'acme', userId: 'visitor', agent: 'scripted-agent' }
  const posted: Backend['posted'] = []

  const github = fakeService({ baseUrl: 'https://api.github.com' }).on('GET', '/user', githubUser)

  let clock = 1797000100
  const slackService = fakeService({ baseUrl: 'https://slack.com/api' })
    .on('POST', '/auth.test', slackAuthTest)
    .on('POST', '/chat.postMessage', request => {
      const body = request.body as { channel?: string; text?: string }
      const message = {
        channel: body.channel ?? '',
        text: body.text ?? '',
        ts: `${clock++}.000100`,
      }
      posted.push(message)
      return {
        ok: true,
        channel: message.channel,
        ts: message.ts,
        message: { type: 'message', bot_id: 'B0BOT', text: message.text, ts: message.ts },
      }
    })

  const services: Record<string, FakeService> = {
    [github.origin]: github,
    [slackService.origin]: slackService,
  }
  // The `fetch` of the runtime. A request to another origin fails: the page has no real service.
  const serviceFetch: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const service = services[url.origin]
    if (!service) return Promise.reject(new Error(`The demo has no fake service at ${url.origin}`))
    return service.fetch(input, init)
  }

  const biscuit = createBiscuit({
    // The base of the GitHub connector with no REST action group: auth, mapping, references
    // and the two GraphQL actions. The Slack connector has no smaller entry.
    connectors: [githubConnector({ actions: [] }), slack],
    store: memoryStore(),
    secrets: async () => undefined,
    fetch: serviceFetch,
    policy: demoPolicy,
    http: { sleep: async () => undefined },
  })

  // Each connection comes from the token flow of its connector, against the fake service.
  const connections = {
    github: await biscuit.connections.createWithToken('github', {
      caller,
      kind: 'user',
      credentials: { accessToken: 'fake-github-token' },
    }),
    slack: await biscuit.connections.createWithToken('slack', {
      caller,
      kind: 'install',
      credentials: { accessToken: 'fake-slack-token' },
    }),
  }

  if (options.seed !== false) {
    // `apply` writes the mirror and runs the link pass, as a sync page or a webhook does.
    await biscuit.apply(connections.github, [
      { op: 'upsert', record: pullRecord(pullRequest.body) },
    ])
    const message = messageRecord(slackMessage.body, CHANNEL, { workspaceUrl: WORKSPACE_URL })
    if (message) await biscuit.apply(connections.slack, [{ op: 'upsert', record: message }])
  }

  const handler = createHandler(biscuit, {
    publicUrl: 'https://biscuit.invalid',
    authenticate: () => caller,
    // The visitor is the one person of the demo tenant, so the visitor can approve.
    canApprove: () => true,
    canManageConnections: () => true,
  })
  const apiFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init)
    const response = await handler(request)
    // In production, Slack sends a `message` event after a post, and the webhook route writes
    // the new message to the mirror. The page has no Slack to send that event. So the fake
    // backend applies the same record here, after an approve that ran.
    const approve = /\/approvals\/[^/]+\/approve$/.test(new URL(request.url).pathname)
    if (request.method === 'POST' && approve && response.ok) {
      const { approval } = (await response.clone().json()) as { approval: Approval }
      if (approval.state === 'approved') await mirrorPosted(approval)
    }
    return response
  }
  const client = createClient({ baseUrl: API_URL, fetch: apiFetch })

  async function mirrorPosted(approval: Approval): Promise<void> {
    const output = approval.result as { channel?: string; message?: Record<string, unknown> }
    if (!output?.channel || !output.message) return
    const record = messageRecord(output.message, output.channel, { workspaceUrl: WORKSPACE_URL })
    if (record) await biscuit.apply(connections.slack, [{ op: 'upsert', record }])
  }

  return {
    biscuit,
    caller,
    github,
    slack: slackService,
    fetch: apiFetch,
    client,
    connections,
    posted,
  }
}
