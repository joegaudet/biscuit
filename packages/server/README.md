# @biscuit-ts/server

The web process of Biscuit. It serves the action and query API, the OAuth flow and the webhooks.

- One Fetch handler: `(request: Request) => Promise<Response>`.
- No state between requests. It runs as a serverless function.
- Adapters for Hono, Express, Fastify and `node:http`.
- A typed client for a browser or another backend.
- An OpenAPI document, made from the route table.

```ts
import { createHandler, envSecrets, openApiDocument } from '@biscuit-ts/server'
import { createClient } from '@biscuit-ts/server/client'
```

Node 22.12 or later. ESM only. The runtime API is in [`@biscuit-ts/core`](../core/README.md).

## Contents

- [Start](#start)
- [`createHandler`](#createhandler)
- [Routes](#routes)
- [Who can do what](#who-can-do-what)
- [The OAuth flow](#the-oauth-flow)
- [Origins: CSRF and CORS](#origins-csrf-and-cors)
- [Webhooks](#webhooks)
- [MCP](#mcp)
- [Errors](#errors)
- [Adapters](#adapters)
- [Secret sources](#secret-sources)
- [The client](#the-client)
- [OpenAPI](#openapi)
- [Security rules](#security-rules)

## Start

```ts
import { createBiscuit } from '@biscuit-ts/core'
import { createHandler, envSecrets } from '@biscuit-ts/server'
import { listen } from '@biscuit-ts/server/node'

const biscuit = createBiscuit({
  connectors: [github, slack],
  store,
  secrets: envSecrets(),
  stateSecret: process.env.BISCUIT_STATE_SECRET,
  policy,
})

const handler = createHandler(biscuit, {
  publicUrl: 'https://app.example.com',
  sessionSecret: process.env.BISCUIT_SESSION_SECRET,
  afterConnect: '/settings/connections',
  authenticate: async request => {
    const user = await userOfSession(request) // your own session or token check
    return user ? { tenant: user.orgId, userId: user.id } : null
  },
  canApprove: (caller, approval) => isAdmin(caller),
  canManageConnections: (caller, connector, kind) => kind === 'user' || isAdmin(caller),
})

await listen(handler, { port: 3000 })
```

As a function (Vercel, Cloudflare, Deno, Bun):

```ts
export default { fetch: handler }
```

## `createHandler`

```ts
function createHandler(biscuit: Biscuit, options: HandlerOptions): BiscuitHandler

interface BiscuitHandler {
  (request: Request): Promise<Response>
  readonly basePath: string
  readonly maxBodyBytes: number
}
```

| Option                 | Meaning                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------- |
| `publicUrl`            | Required. The public URL of the host app, with no base path: `https://app.example.com`. |
| `authenticate`         | Required. `(request) => Caller \| null`. `null` gives a 401.                            |
| `basePath`             | Where the routes are. Default `/biscuit`.                                               |
| `canApprove`           | `(caller, approval) => boolean`. With no hook, approve and reject answer 403.           |
| `canManageConnections` | `(caller, connectorId, kind, { operation, connection? }) => boolean`. See below.        |
| `sessionSecret`        | Signs the OAuth cookie. 16 characters or more.                                          |
| `session`              | `{ save, load, clear? }`: keep the OAuth `state` in your own session.                   |
| `afterConnect`         | Where the browser goes after the OAuth callback. A URL, or a function.                  |
| `cors`                 | `{ origins, credentials?, allowHeaders?, maxAge? }`.                                    |
| `mcp`                  | `true` or the MCP options: serves MCP at `<basePath>/mcp`. See [MCP](#mcp).             |
| `maxBodyBytes`         | The largest request body. Default 5 MiB.                                                |
| `onError`              | `(error, { request, route? }) => void`. Gets each error that is a fault of the server.  |

The handler writes no log. `onError` gets the raw error: do not log its `cause` or `details`
without a check. An error that the caller caused (a 4xx) does not go to `onError`.

`publicUrl` makes the OAuth redirect URL and the webhook URLs. The handler never reads them
from the `Host` header.

## Routes

Each path is relative to `basePath`. Bodies and answers are JSON, except the webhook route.

| Method | Path                                          | Caller    | Answer                                                                                 |
| ------ | --------------------------------------------- | --------- | -------------------------------------------------------------------------------------- |
| GET    | `/health`                                     | none      | `{ status: 'ok' }`                                                                     |
| GET    | `/openapi.json`                               | none      | The OpenAPI document                                                                   |
| GET    | `/connectors`                                 | yes       | `{ connectors: ConnectorSummary[] }`                                                   |
| GET    | `/actions?connector&risk&search&limit&cursor` | yes       | `{ actions: ActionMeta[], total, cursor? }`                                            |
| GET    | `/actions/:name`                              | yes       | `{ action: ActionMeta }`                                                               |
| POST   | `/actions/:name/run`                          | yes       | 200 `{ status: 'done', output, rateLimit? }`, or 202 `{ status: 'pending', approval }` |
| POST   | `/query`                                      | yes       | `QueryPage`: `{ records, cursor? }`                                                    |
| GET    | `/records/:connector/:type/:id`               | yes       | `{ record: StoredRecord }`                                                             |
| GET    | `/records/:connector/:type/:id/links`         | yes       | `{ links: Link[] }`                                                                    |
| GET    | `/approvals?state`                            | yes       | `{ approvals: Approval[] }`                                                            |
| GET    | `/approvals/:id`                              | yes       | `{ approval }`                                                                         |
| POST   | `/approvals/:id/approve`                      | approver  | `{ approval }`, with `state` `approved` or `failed`                                    |
| POST   | `/approvals/:id/reject`                       | approver  | `{ approval }`                                                                         |
| GET    | `/connections?connector`                      | yes       | `{ connections: Connection[] }`                                                        |
| GET    | `/connections/:id`                            | yes       | `{ connection, sync: SyncStatus[] }`                                                   |
| POST   | `/connections/:connector/start`               | manager   | `{ url }`, and the state cookie                                                        |
| GET    | `/connections/:connector/callback`            | the state | 303 to `afterConnect`, or `{ connection }`                                             |
| POST   | `/connections/:connector/token`               | manager   | 201 `{ connection }`                                                                   |
| DELETE | `/connections/:id`                            | manager   | 204                                                                                    |
| POST   | `/webhooks/:connector`                        | signature | The text answer of `biscuit.webhook`                                                   |

Request bodies:

| Route                        | Body                                                          |
| ---------------------------- | ------------------------------------------------------------- |
| `POST /actions/:name/run`    | `{ input?, connectionId? }`                                   |
| `POST /query`                | A `Query` of core. An unknown key is a 400.                   |
| `POST /approvals/:id/reject` | `{ reason? }`                                                 |
| `POST /connections/:c/start` | `{ kind?: 'user' \| 'install', settings? }`                   |
| `POST /connections/:c/token` | `{ token, kind?, extra?: Record<string, string>, settings? }` |

Notes:

- `GET /actions` gives 50 actions for each page, 200 at most. Pass `cursor` to get the next
  page. A connector can have 1,300 actions.
- `GET /connectors` gives the id, the name, the auth kinds and the counts. It also gives
  `webhookUrl` and `callbackUrl`: register these with the service.
- `GET /connectors` also gives `nativeTypes: [{ name, title, shared? }]` for each connector.
  `shared` is the shared type of a native type. A browser uses it to find the shared type of
  a `RecordRef`, with no import of a connector package. `types` stays: it is the count.
- `settings` in the two connect bodies is a JSON object of non-secret settings for that one
  connection, for example `{ "baseUrl": "https://flags.eu.example.com" }`. The connector gets
  them merged over its own settings when it checks the account. Another JSON type is a 400. So
  is an object of more than 2000 characters. For OAuth the settings travel in the signed state,
  which the browser can read: do not send a secret.
  A request with `settings` gets 403 unless the `canSetConnectionSettings` hook returns `true`.
  The hook gets `(caller, connectorId, settings)`. A base URL tells the server where to send requests. Check each
  value in the hook, for example against a list of hosts.
- `GET /connections/:id` gives the `SyncState` rows of `biscuit.store.listSyncStates`. The
  `cursor` of a row is not in the answer.
- A path part is URL-encoded: the record id `a/b` is `a%2Fb`.
- A JSON body needs `content-type: application/json`. Another type is a 415.

## Who can do what

The host app owns the policy. This package adds three checks, and each fails closed.

**Callers.** `authenticate` runs for each route that needs a caller. `null`, or a caller with
no tenant, gives a 401. Each core call gets the caller, so each answer holds only data of
`caller.tenant`. A record, a connection or an approval of another tenant is a 404.

**Approvals.** `approve` and `reject` need `canApprove(caller, approval) === true`. With no
hook, both answer 403. A caller sees an approval when they asked for it, or when `canApprove`
is `true` for it. Another caller gets a 404. Never give the approve route to an agent.

**Connections.** `start`, `token` and `DELETE` need `canManageConnections`. With no hook:

- A caller with a `userId` can start a `user` flow, and can remove their own `user` connection.
- No caller can add or remove an `install` connection.

Each caller of a tenant can list the connections of the tenant. A `Connection` holds no token.

## The OAuth flow

1. The browser of the user calls `POST /connections/github/start`. The answer is `{ url }`.
   The answer also sets a cookie that holds the `state`.
2. Send the browser to `url`. The service sends it back to
   `<publicUrl><basePath>/connections/github/callback`.
3. The callback compares the `state` of the query with the cookie. Then it calls
   `biscuit.connections.complete`.
4. The answer is a 303 to `afterConnect`.

On success the URL gets `?connector=github&connection=<id>`. On failure it gets
`?connector=github&error=<code>`. The code is one of `session_mismatch`, `invalid_input`,
`refused`, `upstream`, `not_found`, `config` or `internal`. No error text of the service goes in
the URL. With no `afterConnect`, the callback answers `{ connection }` or a problem.

**The cookie.** `biscuit-oauth-<connector>`: `HttpOnly`, `SameSite=Lax`, `Path=/`, 10 minutes.
On HTTPS it also has `Secure` and the `__Host-` prefix. The value is the state, the tenant and
the user who started, with an HMAC-SHA256 signature from `sessionSecret`. A callback with no
cookie, a cookie of another flow or a changed cookie is refused, and no code is exchanged.

The callback also calls `authenticate`. When it returns a caller, the caller must be the one
who started the flow.

**Your own session.** Pass `session` hooks to keep the state on the server:

```ts
createHandler(biscuit, {
  // ...
  session: {
    save: (request, { connector, state }) => sessionOf(request).set(`oauth:${connector}`, state),
    load: (request, connector) => sessionOf(request).get(`oauth:${connector}`),
    clear: (request, connector) => sessionOf(request).delete(`oauth:${connector}`),
  },
})
```

`save` and `clear` can return a list of `Set-Cookie` values. With no `sessionSecret` and no
`session`, the two OAuth routes answer 500.

**Pasted tokens.** `POST /connections/linear/token` with `{ token }` calls
`biscuit.connections.createWithToken`. No answer repeats the token. Add `settings` for a
connector that serves more than one host.

## Origins: CSRF and CORS

A browser sends an `Origin` header with each write. The handler refuses a `POST` or a `DELETE`
with an `Origin` that is not allowed. The answer is a 403 with the code `CSRF`. This check runs
before `authenticate`.

The allowed origins are the origin of `publicUrl` and each entry of `cors.origins`. The `Host`
header does not count. A request with no `Origin` is accepted, unless it has
`Sec-Fetch-Site: cross-site`: a backend client sends no `Origin`. The webhook route has no
origin check: the signature protects it.

```ts
createHandler(biscuit, {
  // ...
  cors: { origins: ['https://app.example.com'], credentials: true },
})
```

A listed origin gets `Access-Control-Allow-Origin` with its own value, never `*`. Preflight
requests get a 204. `credentials` is `true` by default, so a session cookie works.

Keep your session cookie `SameSite=Lax` or `Strict`. The origin check is the second defence.

## Webhooks

`POST /webhooks/:connector` gives `biscuit.webhook` the exact body text, the headers with
lower-case names, and the query. The connector checks the signature over those bytes. The
handler does not parse the body, and it keeps a byte order mark.

Give the service the `webhookUrl` of `GET /connectors`.

## MCP

The `mcp` option serves the MCP endpoint of [`@biscuit-ts/mcp`](../mcp/README.md) at
`<basePath>/mcp`. It uses the same `authenticate`.

```ts
createHandler(biscuit, {
  // ...
  mcp: { actions: ['github.issues.*'], name: 'acme-app' }, // or `mcp: true`
})
```

- `@biscuit-ts/mcp` is an optional peer. Install it when you set the option.
- The handler loads the package at the first MCP request, with a dynamic `import()`.
- The object takes the options of `createMcpHandler`, without `authenticate`.
- The endpoint is not in the route table and not in the OpenAPI document. It speaks JSON-RPC.
- The MCP endpoint itself does not check the `Origin` header: the host must. This handler does
  it for you. A POST to `<basePath>/mcp` follows the same origin rule as each other write.
  When you mount `createMcpHandler` yourself, at another path, check the `Origin` yourself.
- With no caller, the answer is the 401 of the MCP endpoint, with `WWW-Authenticate`.

## Errors

Each error is an RFC 9457 problem with `content-type: application/problem+json`:

```json
{
  "type": "https://ember-workbench.dev/biscuit/problems/invalid-input",
  "title": "Invalid input",
  "status": 400,
  "detail": "github.issues.create: invalid input at /title.",
  "code": "INVALID_INPUT",
  "errors": [{ "path": "/title", "message": "…" }]
}
```

| Code                     | Status | From                                                      |
| ------------------------ | ------ | --------------------------------------------------------- |
| `INVALID_INPUT`          | 400    | `BiscuitError`, or a bad body or parameter. Has `errors`. |
| `UNAUTHENTICATED`        | 401    | `authenticate` returned `null`.                           |
| `WEBHOOK_SIGNATURE`      | 401    | `BiscuitError`                                            |
| `REFUSED`                | 403    | `BiscuitError`: the policy refused.                       |
| `NO_POLICY`              | 403    | `BiscuitError`: a write or a query with no policy.        |
| `FORBIDDEN`              | 403    | `canApprove` or `canManageConnections` said no.           |
| `CSRF`                   | 403    | The origin is not allowed.                                |
| `SESSION_MISMATCH`       | 403    | The OAuth callback came from another browser.             |
| `NOT_FOUND`              | 404    | `BiscuitError`, or no such route.                         |
| `METHOD_NOT_ALLOWED`     | 405    | Has an `Allow` header.                                    |
| `NO_CONNECTION`          | 409    | `BiscuitError`                                            |
| `NEEDS_REAUTH`           | 409    | `BiscuitError`: the person must connect again.            |
| `PAYLOAD_TOO_LARGE`      | 413    | The body is over `maxBodyBytes`.                          |
| `UNSUPPORTED_MEDIA_TYPE` | 415    | The body is not JSON.                                     |
| `RATE_LIMITED`           | 429    | `BiscuitError`. Has `rateLimit` and `Retry-After`.        |
| `CONFIG`, `INTERNAL`     | 500    | A fixed text. The error goes to `onError`.                |
| `UPSTREAM`               | 502    | `BiscuitError`. Has `upstreamStatus`.                     |

A problem holds the message of a `BiscuitError`. It does not hold `error.details`, except the
input issues and the rate limit. A 500 never holds the message.

`toProblem(error)`, `problemOf(code, detail?)` and `PROBLEMS` are exported.

## Adapters

Each adapter takes the handler. The frameworks are optional peer dependencies.

### Hono

```ts
import { honoApp } from '@biscuit-ts/server/hono'

app.route(handler.basePath, honoApp(handler))
// or: app.all('/biscuit/*', honoHandler(handler))
```

### Express 4 and 5, Connect

```ts
import { expressMiddleware } from '@biscuit-ts/server/express'

app.use(expressMiddleware(handler)) // before express.json()
app.use(express.json())
```

A request outside the base path goes to `next()`. `app.use('/biscuit', expressMiddleware(handler))`
also works.

**The middleware needs the raw body.** A signature covers the exact bytes of a webhook.
`express.json()` must not read the webhook route first. Mount Biscuit before your body parsers.

When a parser did run first, the middleware does this:

| What ran before                                       | Result                                              |
| ----------------------------------------------------- | --------------------------------------------------- |
| Nothing, or a parser that skipped the request         | The middleware reads the bytes.                     |
| `express.raw()` or `express.text()`                   | It uses `req.body`: the bytes are whole.            |
| A parser with a `verify` hook that sets `req.rawBody` | It uses `req.rawBody`.                              |
| `express.json()`, on a JSON route                     | It uses the parsed value.                           |
| `express.json()`, on a webhook route                  | A 500 problem. It never builds the bytes from JSON. |

```ts
// When express.json() must run first, keep the bytes:
app.use(express.json({ verify: (req, _res, buffer) => (req.rawBody = buffer) }))
app.use(expressMiddleware(handler))
```

### Fastify 4 and 5

```ts
import { fastifyPlugin } from '@biscuit-ts/server/fastify'

await app.register(fastifyPlugin(handler)) // no `prefix`
```

In the plugin, each body stays a `Buffer`. The parsers of the rest of your app do not change.

### `node:http`

```ts
import { createServer } from 'node:http'
import { listen, nodeListener } from '@biscuit-ts/server/node'

createServer(nodeListener(handler)).listen(3000)
// or:
const { url, port, close } = await listen(handler, { port: 3000, hostname: '0.0.0.0' })
```

`listen` uses port 0 and `127.0.0.1` by default. `@biscuit-ts/server/node` also exports
`toFetchRequest(req, body)`, `sendFetchResponse(response, res)` and `readRawBody(req, maxBytes)`.

## Secret sources

`createBiscuit({ secrets })` takes a `SecretSource`: `(connector, name) => Promise<string | undefined>`.

The key of a secret is `<prefix><CONNECTOR>_<NAME>`, in upper case with `_` between the words:

```ts
secretKey('github', 'clientSecret') // 'BISCUIT_GITHUB_CLIENT_SECRET'
```

### `envSecrets`

```ts
const secrets = envSecrets() // reads process.env
const other = envSecrets({ prefix: 'APP_', env: myEnv })
```

A missing or empty variable gives `undefined`. Core then throws `CONFIG` for a secret it needs.

### `tillSecrets`

```ts
import { load } from '@till-ts/node'
import { manifest } from './till.gen.ts'
import { tillSecrets } from '@biscuit-ts/server'

const env = await load(manifest)
const biscuit = createBiscuit({
  secrets: tillSecrets(env),
  stateSecret: env.BISCUIT_STATE_SECRET,
  // ...
})
```

`tillSecrets(env, { prefix? })` reads the property of the env at each call, so a live change of
Till shows at once. `@till-ts/node` is an optional peer. This package does not import it.

A `till.yml` for GitHub and Slack. Change the references to your own stores:

```yaml
version: 1
environments:
  development: { local: true }
  production: { aws: { region: us-east-1 } }
keys:
  # Biscuit itself
  BISCUIT_STATE_SECRET: # createBiscuit({ stateSecret })
    kind: secret
    development: op://Acme Dev/Biscuit/state_secret
    production: aws-sm://acme/production/biscuit#state_secret
  BISCUIT_SESSION_SECRET: # createHandler({ sessionSecret })
    kind: secret
    development: op://Acme Dev/Biscuit/session_secret
    production: aws-sm://acme/production/biscuit#session_secret
  BISCUIT_ENCRYPTION_KEY: # postgresStore({ encryptionKey }) of @biscuit-ts/store
    kind: secret
    development: op://Acme Dev/Biscuit/encryption_key
    production: aws-sm://acme/production/biscuit#encryption_key
  # GitHub: the OAuth app or the GitHub App of the host app
  BISCUIT_GITHUB_CLIENT_ID:
    kind: secret
    development: op://Acme Dev/GitHub App/client_id
    production: aws-sm://acme/production/github#client_id
  BISCUIT_GITHUB_CLIENT_SECRET:
    kind: secret
    development: op://Acme Dev/GitHub App/client_secret
    production: aws-sm://acme/production/github#client_secret
  BISCUIT_GITHUB_APP_ID:
    kind: secret
    development: op://Acme Dev/GitHub App/app_id
    production: aws-sm://acme/production/github#app_id
  BISCUIT_GITHUB_PRIVATE_KEY:
    kind: secret
    development: op://Acme Dev/GitHub App/private_key
    production: aws-sm://acme/production/github#private_key
  BISCUIT_GITHUB_WEBHOOK_SECRET:
    kind: secret
    development: op://Acme Dev/GitHub App/webhook_secret
    production: aws-sm://acme/production/github#webhook_secret
  # Slack: the Slack app of the host app
  BISCUIT_SLACK_CLIENT_ID:
    kind: secret
    development: op://Acme Dev/Slack App/client_id
    production: aws-sm://acme/production/slack#client_id
  BISCUIT_SLACK_CLIENT_SECRET:
    kind: secret
    development: op://Acme Dev/Slack App/client_secret
    production: aws-sm://acme/production/slack#client_secret
  BISCUIT_SLACK_SIGNING_SECRET:
    kind: secret
    development: op://Acme Dev/Slack App/signing_secret
    production: aws-sm://acme/production/slack#signing_secret
```

The secret names come from each connector: see `secrets` in its auth specs and its README.
The list above follows the GitHub connector as it is today (`clientId`, `clientSecret`, `appId`,
`privateKey`, `webhookSecret`). The Slack names are the usual ones (`clientId`, `clientSecret`,
`signingSecret`): check them against the Slack connector.

## The client

`@biscuit-ts/server/client` has no dependency and no Node API. It runs in a browser.

```ts
import { BiscuitApiError, createClient } from '@biscuit-ts/server/client'

const client = createClient({
  baseUrl: 'https://app.example.com/biscuit', // with the base path
  headers: () => ({ authorization: `Bearer ${token()}` }), // or a plain object
  credentials: 'include', // for a session cookie on another origin
})

const result = await client.actions.run('github.issues.create', { repo: 'a/b', title: 'Bug' })
if (result.status === 'pending') showApprovalCard(result.approval)

try {
  await client.approvals.approve(id)
} catch (error) {
  if (error instanceof BiscuitApiError && error.code === 'FORBIDDEN') showNoAccess()
}
```

| Method                                                         | Route                                     |
| -------------------------------------------------------------- | ----------------------------------------- |
| `health()`                                                     | `GET /health`                             |
| `openapi()`                                                    | `GET /openapi.json`                       |
| `connectors.list()`                                            | `GET /connectors`                         |
| `actions.list(filter?)`, `actions.all(filter?)`                | `GET /actions`                            |
| `actions.get(name)`                                            | `GET /actions/:name`                      |
| `actions.run(name, input?, { connectionId? })`                 | `POST /actions/:name/run`                 |
| `query(query)`                                                 | `POST /query`                             |
| `records.get(ref)`                                             | `GET /records/:connector/:type/:id`       |
| `records.links(ref)`                                           | `GET /records/:connector/:type/:id/links` |
| `approvals.list({ state? })`                                   | `GET /approvals`                          |
| `approvals.get(id)`                                            | `GET /approvals/:id`                      |
| `approvals.approve(id)`                                        | `POST /approvals/:id/approve`             |
| `approvals.reject(id, reason?)`                                | `POST /approvals/:id/reject`              |
| `connections.list({ connector? })`                             | `GET /connections`                        |
| `connections.get(id)`                                          | `GET /connections/:id`                    |
| `connections.start(connector, { kind?, settings? })`           | `POST /connections/:connector/start`      |
| `connections.callbackUrl(connector)`                           | The URL of the callback. Do not fetch it. |
| `connections.createWithToken(connector, { token, settings? })` | `POST /connections/:connector/token`      |
| `connections.remove(id)`                                       | `DELETE /connections/:id`                 |
| `webhooks.deliver(connector, { body, headers })`               | `POST /webhooks/:connector`               |

`actions.all` is an async iterator over each page. `records.get` returns `undefined` for a 404.
Each other answer that is not 2xx throws `BiscuitApiError` with `status`, `code` and `problem`.

## OpenAPI

```ts
import { openApiDocument, routes } from '@biscuit-ts/server'

const document = openApiDocument({ serverUrl: 'https://app.example.com/biscuit' })
```

`routes` is the one route table. The handler matches requests with it, and `openApiDocument()`
is made from it. The build writes `openapi.json`, and a test fails when the file is stale.
Import it as `@biscuit-ts/server/openapi.json`. The server also serves it at `/openapi.json`.

Each operation has `x-biscuit-auth`: `caller`, `none`, `signature` or `session`.
`x-biscuit-problems` lists each problem code with its status.

## Security rules

- **No token in an answer or a log.** The handler writes no log. No route returns credentials.
  A pasted token is replaced by `[redacted]` in an error text.
- **Fail closed.** No caller: 401. No `canApprove`: 403. No session secret: no OAuth.
- **Tenant.** The tenant comes from `authenticate`, never from the request body or the path.
- **OAuth.** The callback checks the browser, then the signed state. A state works one time.
- **Webhooks.** The bytes go to the connector with no change.
- **Redirects.** The handler redirects only to `afterConnect`, which you set.
- **Answers.** Each answer has `cache-control: no-store` and `x-content-type-options: nosniff`.
