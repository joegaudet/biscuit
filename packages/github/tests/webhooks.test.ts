import { isBiscuitError, type Change } from '@biscuit-ts/core'
import { harness, webhookRequest } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { githubConnector, githubSignature, githubWebhooks, WEBHOOK_EVENTS } from '../src/base.js'
import { fixtures, installConnection, smallGithub } from './helpers.js'

const secret = 'fake-webhook-secret'
const connector = githubConnector({ actions: [] })

function request(name: string, over: { secret?: string } = {}) {
  const fixture = fixtures[`webhooks/${name}`]!
  return webhookRequest('github', {
    secret: over.secret ?? secret,
    body: fixture.body,
    headers: fixture.headers,
  })
}

const context = {
  secret: async (name: string) => (name === 'webhookSecret' ? secret : ''),
  fetch,
  redirectUri: '',
  settings: {},
}

async function changes(name: string): Promise<string[]> {
  const list = await githubWebhooks.changes(request(name), {} as never)
  return list.map((change: Change) =>
    change.op === 'upsert'
      ? `upsert ${change.record.type} ${change.record.id}`
      : `${change.op} ${change.ref.type} ${change.ref.id}`,
  )
}

describe('webhooks: signature', () => {
  it('signs as GitHub does: sha256= and the HMAC of the raw body', () => {
    // The test vector of the GitHub docs ("Validating webhook deliveries"). Not in the schema.
    expect(githubSignature("It's a Secret to Everybody", 'Hello, World!')).toBe(
      'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
    )
  })

  it('accepts a good signature and refuses a bad one', async () => {
    const good = request('issues.opened')
    await expect(githubWebhooks.verify(good, context)).resolves.toBeUndefined()
    const refused = async (bad: typeof good): Promise<void> => {
      const error = await githubWebhooks.verify(bad, context).catch((caught: unknown) => caught)
      expect(isBiscuitError(error, 'WEBHOOK_SIGNATURE')).toBe(true)
      expect(String(error)).not.toContain(secret)
    }
    await refused({ ...good, rawBody: `${good.rawBody} ` })
    await refused(request('issues.opened', { secret: 'another-secret' }))
    const { 'x-hub-signature-256': _removed, ...headers } = good.headers
    await refused({ ...good, headers })
    await refused({ ...good, headers: { ...headers, 'x-hub-signature-256': 'sha256=00' } })
  })

  it('reads the delivery id and the account', () => {
    const event = request('issues.opened')
    expect(githubWebhooks.deliveryId?.(event)).toBe('fixture-issues-opened-1')
    // The installation id comes first.
    expect(githubWebhooks.account(event)).toBe('1')
    // With no installation: the login of the repository owner (the ping example of the schema).
    expect(githubWebhooks.account(request('ping'))).toBe('Octocoders')
    expect(githubWebhooks.account({ headers: {}, rawBody: 'not json', query: {} })).toBeUndefined()
  })

  it('names the nine events to subscribe to', () => {
    expect(WEBHOOK_EVENTS).toHaveLength(9)
  })
})

describe('webhooks: changes of each event', () => {
  const cases: [string, string[]][] = [
    ['issues.opened', ['upsert issue octocat/hello-world#1347']],
    ['issues.closed', ['upsert issue octocat/hello-world#1347']],
    ['issues.deleted', ['delete issue octocat/hello-world#1347']],
    [
      'issues.transferred',
      ['delete issue octocat/hello-world#1347', 'upsert issue octocat/spoon-knife#7'],
    ],
    ['issue_comment.created', ['upsert issue_comment octocat/hello-world#issuecomment-1']],
    ['issue_comment.created.2', ['upsert issue_comment octocat/hello-world#issuecomment-2']],
    ['issue_comment.edited', ['upsert issue_comment octocat/hello-world#issuecomment-1']],
    ['issue_comment.deleted', ['delete issue_comment octocat/hello-world#issuecomment-1']],
    ['pull_request.opened', ['upsert pull_request octocat/hello-world#1347']],
    ['pull_request.closed', ['upsert pull_request octocat/hello-world#1347']],
    [
      'pull_request_review.submitted',
      ['upsert pull_request_review octocat/hello-world#12-pullrequestreview-80'],
    ],
    [
      'pull_request_review_comment.created',
      ['upsert pull_request_review_comment octocat/hello-world#discussion_r10'],
    ],
    [
      'pull_request_review_comment.deleted',
      ['delete pull_request_review_comment octocat/hello-world#discussion_r10'],
    ],
    ['repository.created', ['upsert repo octocat/hello-world']],
    ['repository.renamed', ['delete repo octocat/hello-old', 'upsert repo octocat/hello-world']],
    ['repository.deleted', ['delete repo octocat/hello-world']],
    ['installation.created', ['refetch repo octocat/hello-world']],
    ['installation.deleted', ['delete repo octocat/hello-world']],
    ['installation_repositories.added', ['refetch repo octocat/hello-world']],
    ['installation_repositories.removed', ['delete repo octocat/hello-world']],
    ['member.added', ['upsert user octocat']],
    ['member.removed', []],
    ['ping', []],
  ]
  it.each(cases)('%s', async (name, expected) => {
    expect(await changes(name)).toEqual(expected)
  })

  it('covers each fixture file', () => {
    const files = Object.keys(fixtures).filter(key => key.startsWith('webhooks/'))
    expect(files.map(key => key.slice('webhooks/'.length)).sort()).toEqual(
      cases.map(([name]) => name).sort(),
    )
  })

  it('keeps the state and the thread of the event', async () => {
    const [closed] = await githubWebhooks.changes(request('issues.closed'), {} as never)
    expect(closed).toMatchObject({
      record: { shared: { state: 'done', stateLabel: 'closed (completed)' } },
    })
    const [merged] = await githubWebhooks.changes(request('pull_request.closed'), {} as never)
    expect(merged).toMatchObject({ record: { shared: { state: 'done', stateLabel: 'merged' } } })
    const [onPull] = await githubWebhooks.changes(request('issue_comment.created.2'), {} as never)
    expect(onPull).toMatchObject({
      record: { shared: { thread: { type: 'pull_request', id: 'octocat/hello-world#1347' } } },
    })
    const [review] = await githubWebhooks.changes(
      request('pull_request_review.submitted'),
      {} as never,
    )
    expect(review).toMatchObject({
      record: { shared: { thread: { id: 'octocat/hello-world#12' } } },
    })
  })

  it('ignores an event that is not in the list, and a body that is not JSON', async () => {
    const star = webhookRequest('github', {
      secret,
      body: { action: 'created' },
      headers: { 'x-github-event': 'star' },
    })
    expect(await githubWebhooks.changes(star, {} as never)).toEqual([])
    expect(
      await githubWebhooks.changes(
        { headers: { 'x-github-event': 'issues' }, rawBody: '{', query: {} },
        {} as never,
      ),
    ).toEqual([])
  })
})

describe('webhooks: through the runtime', () => {
  const start = () =>
    harness(connector, {
      routes: service => smallGithub(service),
      secrets: { webhookSecret: secret },
      connection: installConnection,
    })

  it('writes the record of an event to the mirror, one time', async () => {
    const h = await start()
    const event = request('issues.opened')
    expect(await h.deliver(event)).toMatchObject({ status: 200, body: 'OK' })
    const ref = { connector: 'github', type: 'issue', id: 'octocat/hello-world#1347' }
    expect(await h.store.getRecord('tenant-1', ref)).toMatchObject({
      title: 'Found a bug',
      scope: 'octocat/Hello-World',
    })
    expect(await h.deliver(event)).toMatchObject({ status: 200, body: 'Duplicate delivery' })
    expect(await h.deliver(request('issues.deleted'))).toMatchObject({ status: 200 })
    expect(await h.store.getRecord('tenant-1', ref)).toBeUndefined()
  })

  it('reads a repository again for installation_repositories.added', async () => {
    const h = await start()
    expect(await h.deliver(request('installation_repositories.added'))).toMatchObject({
      status: 200,
    })
    const repo = await h.store.getRecord('tenant-1', {
      connector: 'github',
      type: 'repo',
      id: 'octocat/hello-world',
    })
    expect(repo?.shared).toMatchObject({ type: 'repo', fullName: 'octocat/Hello-World' })
    expect(h.service.requestsTo('GET', '/repos/{owner}/{repo}')).toHaveLength(1)
    h.verify()
  })

  it('answers 401 to a bad signature and applies nothing', async () => {
    const h = await start()
    const response = await h.deliver(request('issues.opened', { secret: 'another-secret' }))
    expect(response.status).toBe(401)
    expect(
      await h.store.getRecord('tenant-1', {
        connector: 'github',
        type: 'issue',
        id: 'octocat/hello-world#1347',
      }),
    ).toBeUndefined()
  })
})
