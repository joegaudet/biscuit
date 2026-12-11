// Writes `tests/fixtures` from the examples of the GitHub OpenAPI description.
//
//   node codegen/fixtures.ts && pnpm exec prettier --write tests/fixtures
//
// `api/*.json`: a response example of the schema, as it is (`schema-example`).
// `webhooks/*.json`: the schema has examples for `ping` and `check_run` events only. So each
// other event is put together here (`hand-made`): the top-level keys that the schema
// `webhook-<event>-<action>` requires, with the REST examples of the schema as the objects.
// The script fails when a required top-level key is missing.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import config from './biscuit.codegen.ts'

type Dict = Record<string, unknown>

const here = import.meta.dirname
const out = resolve(here, '../tests/fixtures')
const document = JSON.parse(readFileSync(resolve(here, config.source.path), 'utf8')) as {
  components: { examples: Record<string, { value: unknown }>; schemas: Record<string, Dict> }
  'x-webhooks': Record<string, Dict>
}

function example<T = Dict>(name: string): T {
  const found = document.components.examples[name]
  if (!found) throw new Error(`The schema has no example "${name}".`)
  return structuredClone(found.value) as T
}

function write(folder: string, name: string, value: Dict): void {
  mkdirSync(join(out, folder), { recursive: true })
  writeFileSync(join(out, folder, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`)
}

rmSync(out, { recursive: true, force: true })

// ───────────────────────────── API responses ─────────────────────────────

const API: Record<string, string> = {
  'issues.list': 'issue-items',
  'issues.get': 'issue',
  'issue-comments.list': 'issue-comment-items',
  'issue-comments.get': 'issue-comment',
  'pulls.list': 'pull-request-simple-items',
  'pulls.get': 'pull-request',
  'reviews.list': 'pull-request-review-items',
  'reviews.get': 'pull-request-review',
  'review-comments.list': 'pull-request-review-comment-items',
  'review-comments.get': 'pull-request-review-comment',
  'installation.repositories': 'repository-paginated-2',
  'user.repos': 'repository-items-default-response',
  'repos.get': 'full-repository-default-response',
  'orgs.members': 'simple-user-items',
  'user.get': 'private-user-response-with-public-and-private-profile-information',
  'users.get': 'public-user-default-response',
  'user.orgs': 'organization-simple-items',
  'user.installations': 'base-installation-for-auth-user-paginated',
  'app.installation': 'base-installation',
  'app.installation-token': 'installation-token',
  'rate-limit': 'rate-limit-overview',
}
for (const [name, from] of Object.entries(API)) {
  write('api', name, {
    source: { kind: 'schema-example', from: `api.github.com.json#/components/examples/${from}` },
    body: example(from),
  })
}

// ───────────────────────────── Webhook events ─────────────────────────────

const repository = example('full-repository-default-response')
const sender = example<Dict[]>('simple-user-items')[0]!
const issue = { ...example('issue') }
delete issue['pull_request'] // The example is an issue and a pull request at once.
const pullAsIssue = example('issue')
const pull = example('pull-request')
const comment = example('issue-comment')
const review = example('pull-request-review')
const reviewComment = example('pull-request-review-comment')
const installation = example('base-installation')
const listed = [
  {
    id: 1296269,
    node_id: 'MDEwOlJlcG9zaXRvcnkxMjk2MjY5',
    name: 'Hello-World',
    full_name: 'octocat/Hello-World',
    private: false,
  },
]

/** `[event, action, payload]`. Each payload also gets `installation: { id }`. */
const EVENTS: [string, string, Dict][] = [
  ['issues', 'opened', { issue, repository, sender }],
  [
    'issues',
    'closed',
    {
      issue: {
        ...issue,
        state: 'closed',
        state_reason: 'completed',
        closed_at: '2011-04-23T10:00:00Z',
      },
      repository,
      sender,
    },
  ],
  ['issues', 'deleted', { issue, repository, sender }],
  [
    'issues',
    'transferred',
    {
      changes: {
        new_issue: {
          ...issue,
          number: 7,
          html_url: 'https://github.com/octocat/Spoon-Knife/issues/7',
          repository_url: 'https://api.github.com/repos/octocat/Spoon-Knife',
        },
        new_repository: { ...repository, name: 'Spoon-Knife', full_name: 'octocat/Spoon-Knife' },
      },
      issue,
      repository,
      sender,
    },
  ],
  ['issue_comment', 'created', { issue, comment, repository, sender }],
  [
    'issue_comment',
    'created',
    {
      issue: pullAsIssue,
      comment: {
        ...comment,
        id: 2,
        html_url: 'https://github.com/octocat/Hello-World/pull/1347#issuecomment-2',
      },
      repository,
      sender,
    },
  ],
  [
    'issue_comment',
    'edited',
    { changes: { body: { from: 'Me' } }, issue, comment, repository, sender },
  ],
  ['issue_comment', 'deleted', { issue, comment, repository, sender }],
  ['pull_request', 'opened', { number: 1347, pull_request: pull, repository, sender }],
  [
    'pull_request',
    'closed',
    {
      number: 1347,
      pull_request: {
        ...pull,
        state: 'closed',
        merged: true,
        merged_at: '2011-01-27T19:01:12Z',
        closed_at: '2011-01-27T19:01:12Z',
      },
      repository,
      sender,
    },
  ],
  [
    'pull_request_review',
    'submitted',
    { review, pull_request: { ...pull, number: 12 }, repository, sender },
  ],
  [
    'pull_request_review_comment',
    'created',
    { comment: reviewComment, pull_request: { ...pull, number: 1 }, repository, sender },
  ],
  [
    'pull_request_review_comment',
    'deleted',
    { comment: reviewComment, pull_request: { ...pull, number: 1 }, repository, sender },
  ],
  ['repository', 'created', { repository, sender }],
  [
    'repository',
    'renamed',
    { changes: { repository: { name: { from: 'Hello-Old' } } }, repository, sender },
  ],
  ['repository', 'deleted', { repository, sender }],
  ['installation', 'created', { installation, repositories: listed, sender }],
  ['installation', 'deleted', { installation, repositories: listed, sender }],
  [
    'installation_repositories',
    'added',
    {
      installation,
      repository_selection: 'selected',
      repositories_added: listed,
      repositories_removed: [],
      requester: null,
      sender,
    },
  ],
  [
    'installation_repositories',
    'removed',
    {
      installation,
      repository_selection: 'selected',
      repositories_added: [],
      repositories_removed: listed,
      requester: null,
      sender,
    },
  ],
  ['member', 'added', { member: sender, repository, sender }],
  ['member', 'removed', { member: sender, repository, sender }],
]

const seen = new Map<string, number>()
for (const [event, action, fields] of EVENTS) {
  const key = `${event.replaceAll('_', '-')}-${action}`
  const schema = document.components.schemas[`webhook-${key}`]
  if (!schema || !document['x-webhooks'][key])
    throw new Error(`The schema has no webhook "${key}".`)
  const body: Dict = { action, ...fields }
  for (const required of (schema['required'] ?? []) as string[]) {
    if (!(required in body)) throw new Error(`${key}: the required key "${required}" is missing.`)
  }
  if (!body['installation'])
    body['installation'] = { id: 1, node_id: 'MDIzOkludGVncmF0aW9uSW5zdGFsbGF0aW9uMQ==' }
  const count = (seen.get(key) ?? 0) + 1
  seen.set(key, count)
  write('webhooks', count === 1 ? `${event}.${action}` : `${event}.${action}.${count}`, {
    source: {
      kind: 'hand-made',
      note:
        `The top-level keys of the schema webhook-${key}. The objects are REST examples of ` +
        'the schema (components/examples), so they are not the exact webhook shapes.',
    },
    headers: { 'x-github-event': event, 'x-github-delivery': `fixture-${key}-${count}` },
    body,
  })
}

// The one event of this set that has an example in the schema.
write('webhooks', 'ping', {
  source: { kind: 'schema-example', from: 'api.github.com.json#/components/examples/ping' },
  headers: { 'x-github-event': 'ping', 'x-github-delivery': 'fixture-ping-1' },
  body: example('ping'),
})
console.log(
  `fixtures: ${Object.keys(API).length} API responses, ${EVENTS.length + 1} webhook events`,
)
