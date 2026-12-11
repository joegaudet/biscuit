# @biscuit-ts/test-support

The test kit for Biscuit connectors. Each connector uses it, built-in or third-party (FR-14).

- `fakeService`: a fake `fetch` for one service, with routes and a request log.
- `harness`: a ready `createBiscuit` runtime for one connector.
- Fixture files with a `source`, and `signWebhook` for five signature schemes.
- `connectorConformance`: the vitest suite that each connector must pass.

```ts
import { fakeService, harness, signWebhook } from '@biscuit-ts/test-support'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
```

`@biscuit-ts/core` is a peer dependency. `vitest` is a peer dependency of the `/conformance`
entry only. `graphql` is an optional peer dependency: install it to check against GraphQL SDL.

No test may call a real service. Pass `service.fetch` where the code takes a `fetch`.

## Contents

- [The conformance suite](#the-conformance-suite)
- [`fakeService`](#fakeservice)
- [`harness`](#harness)
- [Fixtures](#fixtures)
- [Webhook signatures](#webhook-signatures)
- [Policies](#policies)
- [Record checks](#record-checks)
- [Limits](#limits)

## The conformance suite

Put this in `tests/conformance.test.ts` of the connector package:

```ts
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { cursorPages, loadFixtures } from '@biscuit-ts/test-support'
import { acme } from '../src/index.js'
import { operationIds } from '../src/generated/operations.js'

const fixtures = loadFixtures(new URL('./fixtures', import.meta.url).pathname)

connectorConformance(acme, {
  // The routes of the fake service. They run again for each check.
  routes: service =>
    service
      .on('GET', '/me', fixtures['me'])
      .on('GET', '/issues', cursorPages(fixtures['issues/list'].body as unknown[]))
      .on('GET', '/issues/{id}', fixtures['issues/get']),
  service: { openapi }, // optional: check each fixture against the schema
  secrets: { webhookSecret: 'fake-webhook-secret' },
  readExceptions: ['acme.issues.search'], // a POST that only reads
  schemaOperations: operationIds, // from codegen
  actionSamples: { 'acme.issues.get': { id: '1' } },
  webhook: { scheme: 'github', secret: 'fake-webhook-secret' },
  webhookFixtures: [fixtures['events/issue-opened']],
  referenceSamples: [
    {
      text: 'See https://acme.test/issues/42',
      ref: { connector: 'acme', type: 'issue', id: '42' },
    },
  ],
})
```

The suite registers one `describe` block with one test for each check. A check that does not
apply shows as skipped, with the reason. A failure names each action, resource or fixture:

```
actions.risk found 1 problem(s) in connector "acme":
  - acme.issues.search: the risk is `read` but the method is POST /issues/search. Label it write, …
```

### The checks

| Check                | What it proves                                                                                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `define`             | `defineConnector` accepts the connector.                                                                                                                                               |
| `actions.names`      | The connector id and each action name are well-formed, unique and start with the id.                                                                                                   |
| `actions.meta`       | Each action has a title, a description of 12 characters or more, and a valid risk.                                                                                                     |
| `actions.input`      | Each `input` has `type: 'object'`, compiles as JSON Schema, and each `$ref` resolves.                                                                                                  |
| `actions.risk`       | No `read` action uses POST, PUT, PATCH or DELETE, or a GraphQL mutation. No hand-written `read` action has a name with delete, remove, destroy, archive or purge.                      |
| `parity`             | Each id in `schemaOperations` has an action with that `operation`, or an entry in `connector.skipped` with a reason (FR-3).                                                            |
| `auth.specs`         | Each auth spec lists its secrets. An OAuth spec lists `clientId` and has https URLs.                                                                                                   |
| `auth.oauth`         | `connections.start` then `connections.complete` work against the fake service. `identify` returns an account. The connection holds no token.                                           |
| `auth.token`         | `connections.createWithToken` works and `identify` returns an account.                                                                                                                 |
| `http.origin`        | Credentials go on a request to the base URL. No credential is in a URL. No credential goes to another origin. Each sample input runs.                                                  |
| `http.refresh`       | One 401 leads to one refresh and one retry with the new token. A 401 that stays gives `NEEDS_REAUTH`, with no loop.                                                                    |
| `http.leak`          | No output and no error of a sample input holds a fake token or secret. This is also true when the service echoes the token in a 400 response.                                          |
| `webhooks.signature` | A good signature is accepted. A tampered body, another secret, a missing header and a stale timestamp give `WEBHOOK_SIGNATURE`. The runtime answers 401.                               |
| `webhooks.delivery`  | `deliveryId` gives one id for one request, also when the service sends the event again.                                                                                                |
| `webhooks.changes`   | Each fixture event gives valid changes, and the runtime answers 200.                                                                                                                   |
| `sync.pull`          | Each resource pulls its pages to `done: true`. Each record is valid (see [Record checks](#record-checks)).                                                                             |
| `sync.resume`        | A pull from a middle cursor gives the records of the later pages, and does not start from the beginning.                                                                               |
| `sync.fetch`         | `fetch` returns the record of a ref, and a `refetch` change writes it.                                                                                                                 |
| `references.pattern` | Each pattern has the `g` flag, does not match the empty string, and ends in 2 seconds on long texts. The pattern runs in a worker thread, so a slow one cannot block the test process. |
| `references.samples` | Each sample text gives the expected ref. `ref: null` means no ref.                                                                                                                     |

The checks from `auth.oauth` on run the connector. They are skipped when `defineConnector`
refuses it.

### Options

```ts
interface ConformanceOptions {
  routes?: (service: FakeService) => void
  service?: Partial<FakeServiceOptions> // openapi, graphqlSchema, graphqlPath, baseUrl
  secrets?: Record<string, string> // clientId and clientSecret have fake defaults
  settings?: Record<string, Json>
  connection?: Partial<Connection> // for example { account, meta }
  credentials?: Credentials // default { accessToken: FAKE_ACCESS_TOKEN }
  authOrigins?: string[] // other origins that can get credentials (an upload host)

  minDescriptionLength?: number // default 12
  readExceptions?: string[]
  schemaOperations?: string[]

  oauth?: { token?: Record<string, unknown> } // more fields of the fake token response
  customAuth?: Record<number, Record<string, string>> // callback params, by auth index
  actionSamples?: Record<string, unknown> // inputs to run, by action name

  webhook?: {
    scheme: 'github' | 'slack' | 'linear' | 'notion' | 'benchdog' | WebhookSigner
    secret: string
    signatureHeader?: string // needed with a custom scheme
    timestamped?: boolean // for a custom scheme that signs a time
    staleSeconds?: number // default 3600
    prepareBody?: (body: unknown, timestamp: Date) => unknown
    minChanges?: number // default 0
  }
  webhookFixtures?: { name: string; body: unknown; headers?: Record<string, string> }[]

  sync?: Record<string, { refetch?: RecordRef | false; singlePage?: boolean; maxPages?: number }>
  searchableTypes?: string[]
  referenceSamples?: { text: string; ref: RecordRef | null }[]
  referenceTimeoutMs?: number // default 2000
  skip?: CheckId[]
}
```

Notes:

- **Routes.** The suite adds three routes first: the `tokenUrl` of each OAuth spec, and two
  probe URLs. Your routes come after and win. `identify` needs a route when it calls the service.
- **The fake token response** is `access_token`, `refresh_token`, `token_type`, `expires_in`
  and `scope`. Add service fields with `oauth.token`, for example `team` for Slack.
- **Missing routes fail.** A request with no route fails the check that sent it.
- **The webhook secret.** Put the value in `webhook.secret`. Put the same value in `secrets`,
  under the name that `verify` reads.
- **Linear.** With the `linear` scheme, a `webhookTimestamp` in the body is set to the send time
  before the body is signed. The stale check sends an old one.
- **`sync.resume`** needs two pages or more. Set `sync.<name>.singlePage` for a service with no
  pages.
- **`skip`** leaves a check out. Say why in a comment.

### Run the checks with no test runner

```ts
import { runConformance, formatProblems } from '@biscuit-ts/test-support'

const results = await runConformance(acme, options)
// [{ id: 'actions.risk', title, skipped?, problems: [{ check, subject, message }] }, …]
```

`conformanceChecks(connector, options)` returns the checks themselves: `{ id, title, skipped?,
run() }`. These two functions do not import vitest.

## `fakeService`

```ts
const service = fakeService({
  baseUrl: 'https://api.acme.test/v1',
  strict: true, // default
  openapi, // optional: an OpenAPI 3 or Swagger 2 document
  openapiIgnore: ['/health'], // paths that the OpenAPI check skips
  graphqlSchema, // optional: SDL text or a GraphQLSchema
  graphqlPath: '/graphql', // default; an absolute URL names an endpoint outside the base path
})
```

### Routes

```ts
service
  .on('GET', '/repos/{owner}/{repo}/issues', request => [{ id: 1, owner: request.params.owner }])
  .on('GET', '/issues/{id}', fixtures['issues/get']) // a Fixture
  .on('POST', '/issues', request => reply(request.body, { status: 201 }))
  .on('DELETE', '/issues/{id}') // no answer: 204
  .on('POST', 'https://acme.test/oauth/token', { access_token: 'fake' }) // another origin
  .on('POST', 'https://api.acme.test/oauth/token', { access_token: 'fake' }) // outside /v1
```

- A path is below the base URL. With the base URL `https://api.acme.test/v1`, the route
  `/issues` answers `https://api.acme.test/v1/issues` only.
- An absolute URL matches its whole path. Use it for another origin. Use it also for a path of
  the base origin that is outside the base path, for example a token URL.
- `requestsTo(method, path)` takes the same two forms.
- GitHub Enterprise Server has REST at `/api/v3` and GraphQL at `/api/graphql`. Set
  `graphqlPath: 'https://ghe.test/api/graphql'` with the base URL `https://ghe.test/api/v3`.
- `{name}` matches one path part. `{name+}` matches the rest of the path. A `RegExp` also works.
- The method `'*'` matches each method.
- The route that you add last wins. So a test can replace a default route.
- A handler returns a `Response`, a `reply(body, { status, headers })`, or a value. A value is
  sent as JSON with status 200. `undefined` gives 204.

### GraphQL

```ts
service.graphql('issues', (call, request) => ({ nodes: [], pageInfo: { hasNextPage: false } }))
service.graphql('IssueCreate', { success: true }) // by operation name
service.graphql('viewer', () => graphqlErrors('Not allowed'))
```

The key is the operation name or the first root field. The handler gets `{ query, variables,
operationName, operationType, field, responseKey }`. Its return value is the value of the field:
the service answers `{ data: { <field>: value } }`.

### The request log

`service.requests` holds each request, in order:

```ts
interface FakeRequest {
  method: string
  url: URL
  path: string // below the base URL
  params: Record<string, string>
  query: URLSearchParams
  headers: Headers
  body: unknown // parsed JSON, a form as an object, or text
  text: string | undefined
  form: FormData | undefined
  graphql: FakeGraphqlCall | undefined
  route: string | undefined // 'GET /issues/{id}'
  simulated: number | undefined // the status of a simulated failure
}

service.requestsTo('POST', '/issues') // the requests of one route
service.reset() // empties the log; the routes stay
```

### Strict mode

A request with no route gets a 404 and goes in `service.unmatched`. `service.verify()` then
throws. Call it after each test:

```ts
afterEach(() => service.verify())
```

The answer is a 404 and not a thrown error, because the HTTP client of core waits and retries
after a network failure. `verify()` also throws for each schema violation.

### Auth helpers

```ts
service.assertAuthOnlyToOrigin([FAKE_ACCESS_TOKEN]) // throws when a token went elsewhere
service.authLeaks([FAKE_ACCESS_TOKEN], ['https://uploads.acme.test']) // the requests at fault
```

A leak is a request to another origin with a secret in a header, the URL or the body. With no
secret list, each `Authorization` header to another origin is a leak.

### Simulated failures

```ts
service.unauthorized() // the next request gets a 401
service.rateLimited({ retryAfter: 0, times: 2 }) // 429 with Retry-After
service.serverError({ status: 502, times: 3 }) // 5xx, with Retry-After: 0
service.fail({ status: 409, body: { message: 'Conflict' }, method: 'POST', path: '/issues/{id}' })
```

Failures answer before the routes, in the order you add them. `method` and `path` limit one.
`rateLimited` and `serverError` send `Retry-After: 0` by default, so the client of core does not
wait.

### Pagination helpers

```ts
service.on('GET', '/issues', linkHeaderPages(issues)) // ?page=&per_page=, Link: rel="next"
service.on('GET', '/items', cursorPages(items)) // ?cursor=&limit= → { items, next_cursor, has_more }
service.on(
  'POST',
  '/query',
  cursorPages(pages, {
    cursorParam: 'start_cursor', // read from the query or the JSON body
    limitParam: 'page_size',
    shape: page => ({ results: page.items, next_cursor: page.nextCursor ?? null }),
  }),
)
service.graphql('issues', relayPages(issues)) // variables first and after
relayConnection(issues, { first: 2, after }) // { nodes, edges, pageInfo }
```

### Schema checks

With `openapi`, each request to the base URL is checked:

- The method and the path must be in the document.
- OpenAPI 3: each required query parameter must be there.
- A JSON request body must match the request schema.
- The status must be in the document, and a JSON response must match its schema.

With `graphqlSchema`, each GraphQL request is checked. The service runs the document over your
fixture data with the default resolvers of `graphql`. An unknown field, a wrong variable, a
missing non-null field or a bad enum value fails. The answer holds only the selected fields.
Key the fixture data by field name, not by alias.

A violation gives a 422 answer and goes in `service.violations`. Simulated failures are not
checked.

## `harness`

```ts
const h = await harness(acme, {
  routes: service => service.on('GET', '/issues/{id}', { id: '1', title: 'Bug' }),
  secrets: { webhookSecret: 'fake-webhook-secret' },
  policy: askFor(['public']), // default allowAll(); null: no policy
  connection: { kind: 'install', account: 'team-1' },
})

const issue = await h.run('acme.issues.get', { id: '1' }) // the output
const result = await h.runResult('acme.messages.post', input) // the RunResult, also pending
const run = await h.sync('issues') // pulls to done and applies each page
const response = await h.deliver(webhookRequest('github', { secret, body, headers }))
h.verify()
```

`harness` is async. It returns:

| Field                       | Meaning                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `biscuit`, `store`          | `createBiscuit` with `memoryStore()`, the policy, the secrets and `service.fetch`.            |
| `service`                   | The fake service, at the base URL of the connector.                                           |
| `caller`                    | `{ tenant: 'tenant-1', userId: 'user-1' }`.                                                   |
| `connection`, `connections` | Connections with fake credentials. The kind defaults to the kind of the first auth.           |
| `run`, `runResult`          | `biscuit.run` for the caller.                                                                 |
| `sync(name, options?)`      | Returns `{ pages, cursors, changes, records, done }`. Options: `cursor`, `maxPages`, `apply`. |
| `deliver(request)`          | `biscuit.webhook`, with lower case header names.                                              |
| `context(connection?)`      | A `SyncContext` whose HTTP client does not wait before a retry.                               |
| `verify()`                  | `service.verify()`.                                                                           |

Other options: `service`, `serviceOptions`, `settings`, `tenant`, `userId`, `credentials`,
`connections`, `otherConnectors`, `store`, `now`, `mode`, `http`.

No HTTP client of the harness waits before a retry: `harness` passes
`http: { sleep: async () => undefined }` to `createBiscuit`. So a retry in `biscuit.run` costs
no time. Pass `http: { sleep, maxRetries, baseDelayMs, maxDelayMs }` to change it. A wait that
is longer than `maxDelayMs` (30 seconds) still fails at once with `RATE_LIMITED`.

The fake values are `FAKE_ACCESS_TOKEN`, `FAKE_REFRESH_TOKEN`, `FAKE_REFRESHED_TOKEN` and
`DEFAULT_SECRETS`. They belong to no service.

## Fixtures

A fixture file is JSON, and it says where the payload came from:

```json
{
  "source": { "kind": "schema-example", "from": "api.github.com.json#/components/examples/issue" },
  "status": 200,
  "headers": { "x-github-event": "issues" },
  "body": { "id": 1, "title": "Bug" }
}
```

| `source.kind`    | Meaning                                                             |
| ---------------- | ------------------------------------------------------------------- |
| `recorded`       | A real response or event of the service, with the secrets removed.  |
| `schema-example` | An example in the published schema of the service.                  |
| `vendor-sdk`     | A sample or a type of the SDK of the vendor.                        |
| `hand-made`      | A person or an agent wrote it. It proves nothing about the service. |

`source.from` is needed for each kind but `hand-made`. Never label an invented payload
`recorded`.

```ts
const fixtures = loadFixtures('tests/fixtures') // { 'issues/get': Fixture, … }
const one = recordedFixture('tests/fixtures/issues/get.json')
const inline = fixture({ id: 1 }, { kind: 'hand-made' })

service.on('GET', '/issues/{id}', one) // status, headers and body of the file
one.body // the payload
```

A fixture also fits `webhookFixtures`: `name`, `headers` and `body`.

## Webhook signatures

```ts
const { headers, rawBody } = signWebhook('github', { secret, body })
const request = webhookRequest('slack', { secret, body, timestamp, headers: { 'X-Event': 'x' } })
```

| Scheme     | Headers                                                                            |
| ---------- | ---------------------------------------------------------------------------------- |
| `github`   | `x-hub-signature-256: sha256=<HMAC-SHA256 of the raw body>`                        |
| `slack`    | `x-slack-signature: v0=<HMAC of "v0:{ts}:{body}">` and `x-slack-request-timestamp` |
| `linear`   | `linear-signature: <hex HMAC-SHA256 of the raw body>`                              |
| `notion`   | `x-notion-signature: sha256=<HMAC-SHA256 of the raw body>`                         |
| `benchdog` | `x-benchdog-signature: sha256=<HMAC-SHA256 of the raw body>`                       |

A body that is not a string is sent as `JSON.stringify(body)`. Header names are lower case. Pass
a function `({ secret, rawBody, timestamp }) => headers` for another scheme.

## Policies

```ts
allowAll() // runs each write, shows each record
askFor(['destructive', 'public']) // asks a person for these risks (the default list)
refuseAll() // refuses each write and each query
scriptedPolicy([{ decision: 'run' }, { decision: 'ask' }]) // in order; then refuses. Has `.requests`.
```

## Record checks

```ts
recordProblems(record, connector, { types, searchableTypes }) // string[]
changeProblems(change, connector)
holdsSecret(valueOrError, [FAKE_ACCESS_TOKEN]) // boolean
```

A valid record has:

- The id of the connector, a type from `connector.types`, and an id that is not empty.
- `data` that is plain JSON.
- An absolute `url`, when it has one. ISO times in `updatedAt` and in the shared record.
- A shared record of the type that its `NativeType.shared` declares, and none when it declares none.
- `text`, when its type maps onto `message` or `work-item` (or is in `searchableTypes`).

## Limits

- `biscuit.run` uses the HTTP client of the runtime. That client waits 500 ms and more before
  it retries a 5xx with no `Retry-After`. So `serverError` sends `Retry-After: 0`.
- The OpenAPI check does not check path, header or form parameters, and no Swagger 2 parameters.
- The GraphQL route parser reads the first root field only.
- `sync.resume` compares record ids. It does not prove that a cursor survives a restart of the
  service.
