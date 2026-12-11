# biscuit-rails

A thin Rails client of the [Biscuit](https://ember-workbench.dev/biscuit/) server.

Biscuit runs in a Node web process ([`@biscuit-ts/server`](../../packages/server/README.md)).
That process holds the connectors, the tokens and the policy. This gem calls its HTTP API from
a Rails app: run an action, query the mirror, read approvals and connections.

- `Biscuit::Client`: one method for each route of the API.
- `Biscuit::Token`: a short-lived signed token that tells the server who the caller is.
- `Biscuit::Rails::Railtie`: `config.biscuit` and `Biscuit.client`.
- `Biscuit::Rails::Controller`: a concern with `biscuit` and `biscuit_for`.

The gem does not run a connector. It does not receive webhooks. It keeps no token of a service.

Ruby 3.3 or later. Rails 7.1 or later. The client uses `net/http` of Ruby and has no other
dependency.

> **The name is not free.** The gem is not published. RubyGems already has a `biscuit-rails`
> gem from another author: a cookie consent banner (0.3.0, checked 2026-12-11). RubyGems also
> has a `biscuit` gem, and both can define a `Biscuit` module. This gem needs another name
> before a release. `biscuit-ts-rails` and `biscuit-client` were free on the same day.

## Contents

- [Install](#install)
- [Configure](#configure)
- [Use it in a controller](#use-it-in-a-controller)
- [Use it in a job](#use-it-in-a-job)
- [The client](#the-client)
- [The result of a run](#the-result-of-a-run)
- [The caller](#the-caller)
- [Errors](#errors)
- [Timeouts and retries](#timeouts-and-retries)
- [Webhooks](#webhooks)
- [The OAuth flow](#the-oauth-flow)
- [Not in this gem](#not-in-this-gem)
- [Security rules](#security-rules)
- [Develop](#develop)

## Install

```ruby
# Gemfile
gem "biscuit-rails"
```

## Configure

```ruby
# config/initializers/biscuit.rb
Rails.application.configure do
  config.biscuit.base_url = "https://app.example.com/biscuit" # with the base path
  config.biscuit.secret = Rails.application.credentials.dig(:biscuit, :client_secret)
  config.biscuit.tenant_of = ->(user) { user.organization_id }
end
```

| Option                                          | Meaning                                                           |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| `base_url`                                      | Required. The URL of the Biscuit API, with the base path.         |
| `secret`                                        | The secret of the caller tokens. 32 bytes or more.                |
| `tenant_of`                                     | `(user) -> tenant`. `biscuit_for(user)` needs it.                 |
| `user_id_of`                                    | `(user) -> user id`. Default: `user.id.to_s`.                     |
| `audience`, `token_ttl`                         | The `aud` claim (`"biscuit"`) and the lifetime in seconds (`60`). |
| `auth`                                          | A callable for your own scheme. See [The caller](#the-caller).    |
| `open_timeout`, `read_timeout`, `write_timeout` | Seconds. Defaults: 5, 30, 30.                                     |
| `retries`, `backoff`, `max_backoff`             | See [Timeouts and retries](#timeouts-and-retries).                |
| `headers`                                       | Headers of each request.                                          |

The Railtie reads `config.biscuit` after each initializer. An unknown option is an error.

Outside Rails, use `Biscuit.configure { |config| ... }` with the same options, or make a
`Biscuit::Client` yourself. `require "biscuit"` loads the client with no Rails code.

## Use it in a controller

```ruby
class ApplicationController < ActionController::Base
  include Biscuit::Rails::Controller
end

class IssuesController < ApplicationController
  def create
    result = biscuit.actions.run("github.issues.create", { "repo" => "acme/app", "title" => params[:title] })
    if result.pending?
      render json: { approval: result.approval["id"] }, status: :accepted
    else
      render json: result.output
    end
  end
end
```

- `biscuit` is a client for `current_user`. Each request makes one.
- `biscuit_for(user)` is a client for another user. The tenant comes from `tenant_of`.
- `biscuit_for(tenant: "acme")` is a client for a tenant with no user.
- `biscuit_for(user, tenant: "acme")` sets both.

With no tenant, `biscuit_for` raises `Biscuit::ConfigurationError`. The client never guesses a
tenant. The three methods are private, so no route reaches them.

## Use it in a job

```ruby
class SyncIssuesJob < ApplicationJob
  def perform(organization_id)
    client = Biscuit.client(tenant: organization_id)
    page = client.query({ "type" => "issue", "where" => { "state" => "open" }, "limit" => 50 })
    page["records"].each { |record| ... }
  end
end
```

`Biscuit.client(tenant:, user_id: nil, claims: nil)` signs a token for each request.
`Biscuit.client(auth: callable)` uses your own headers. `Biscuit.client` uses `config.biscuit.auth`.

## The client

An answer is the parsed JSON of the server. The keys are strings, with the names of the API:
`result["connectionId"]`, not `connection_id`. The shapes are in
[`openapi.json`](../../packages/server/openapi.json).

| Method                                                                       | Route                                     |
| ---------------------------------------------------------------------------- | ----------------------------------------- |
| `health`                                                                     | `GET /health`                             |
| `openapi`                                                                    | `GET /openapi.json`                       |
| `connectors.list`                                                            | `GET /connectors`                         |
| `actions.list(connector:, risk:, search:, limit:, cursor:)`                  | `GET /actions`                            |
| `actions.all(connector:, risk:, search:, limit:)`                            | `GET /actions`, each page                 |
| `actions.get(name)`                                                          | `GET /actions/:name`                      |
| `actions.run(name, input = nil, connection_id: nil)`                         | `POST /actions/:name/run`                 |
| `query(query)`                                                               | `POST /query`                             |
| `records.get(ref)`                                                           | `GET /records/:connector/:type/:id`       |
| `records.links(ref)`                                                         | `GET /records/:connector/:type/:id/links` |
| `approvals.list(state:)`                                                     | `GET /approvals`                          |
| `approvals.get(id)`                                                          | `GET /approvals/:id`                      |
| `approvals.approve(id)`                                                      | `POST /approvals/:id/approve`             |
| `approvals.reject(id, reason = nil)`                                         | `POST /approvals/:id/reject`              |
| `connections.list(connector:)`                                               | `GET /connections`                        |
| `connections.get(id)`                                                        | `GET /connections/:id`                    |
| `connections.start(connector, kind:, settings:)`                             | `POST /connections/:connector/start`      |
| `connections.callback_url(connector)`                                        | The URL of the callback. Do not fetch it. |
| `connections.create_with_token(connector, token:, kind:, extra:, settings:)` | `POST /connections/:connector/token`      |
| `connections.remove(id)`                                                     | `DELETE /connections/:id`                 |

- Each keyword is optional, except `token:`.
- `actions.all` gives an Enumerator, or calls a block for each action.
- A `ref` is `{ connector:, type:, id: }`, with symbol or string keys.
- `records.get` gives `nil` for a 404. Each other answer that is not 2xx raises.
- A `query` is a Hash with the keys of the API: `type`, `shared`, `where`, `search`, `ids`,
  `linkedTo`, `updatedSince`, `connectors`, `limit`, `cursor`, `order`.
- A path part is URL-encoded for you: the record id `a/b` goes out as `a%2Fb`.
- Each connector of `connectors.list` has `nativeTypes`: an Array of `{ "name", "title", "shared" }`.
  `shared` is the shared type of the native type. It is absent when there is none.
- `settings:` is a Hash of non-secret settings of one connection, for example a base URL.
  The server answers 403 (`Biscuit::ForbiddenError`) unless its `canSetConnectionSettings` hook
  allows them. Put a secret in `extra:`, never in `settings:`.

```ruby
client.connections.create_with_token(
  "github", token: token, settings: { "baseUrl" => "https://ghe.example.com/api/v3" }
)
```

```ruby
client = Biscuit::Client.new(
  base_url: "https://app.example.com/biscuit",
  auth: Biscuit::Token.new(secret: secret).auth(tenant: "acme", user_id: "42"),
  read_timeout: 10
)
client.actions.all(connector: "github", risk: "read").each { |action| puts action["name"] }
```

## The result of a run

`actions.run` gives a `Biscuit::Run::Done` or a `Biscuit::Run::Pending`.

| Value                   | When                                | Fields                             |
| ----------------------- | ----------------------------------- | ---------------------------------- |
| `Biscuit::Run::Done`    | 200: the action ran.                | `output`, `rate_limit` (or `nil`)  |
| `Biscuit::Run::Pending` | 202: the action waits for a person. | `approval`: the Approval as a Hash |

Both have `status` (`"done"` or `"pending"`), `done?` and `pending?`. Both match a pattern:

```ruby
case biscuit.actions.run("slack.chat.postMessage", { "channel" => "C1", "text" => "Hi" })
in Biscuit::Run::Done(output:) then output["ts"]
in Biscuit::Run::Pending(approval:) then ApprovalMailer.ask(approval["id"]).deliver_later
end
```

A pending run is not an error. A refused run raises `Biscuit::RefusedError`.

## The caller

The Node process decides who the caller is. Its `authenticate(request)` hook reads each request
and returns `{ tenant, userId }`. This gem adds the headers that your hook expects.

### A signed token

The default is a JWT with HMAC-SHA256 (HS256). Rails and Node share one secret.

```ruby
token = Biscuit::Token.new(secret: secret) # audience: "biscuit", ttl: 60
token.sign(tenant: "acme", user_id: "42")  # "eyJhbGciOiJIUzI1NiIs…"
```

| Claim        | Value                                         |
| ------------ | --------------------------------------------- |
| `tenant`     | The tenant. Required.                         |
| `sub`        | The user id, as text. Absent for a tenant.    |
| `aud`        | `"biscuit"`, or the `audience` option.        |
| `iat`, `exp` | The time of the request, and 60 seconds more. |
| `claims`     | The `claims:` Hash, when you give one.        |

The client signs a new token for each request, and for each retry. The header is
`Authorization: Bearer <token>`.

Verify the token in the Node process:

```ts
import { createHandler } from '@biscuit-ts/server'
import { jwtVerify } from 'jose'

const secret = new TextEncoder().encode(process.env.BISCUIT_CLIENT_SECRET)

const handler = createHandler(biscuit, {
  publicUrl: 'https://app.example.com',
  authenticate: async request => {
    const header = request.headers.get('authorization') ?? ''
    if (!header.startsWith('Bearer ')) return null
    try {
      const { payload } = await jwtVerify(header.slice(7), secret, {
        algorithms: ['HS256'],
        audience: 'biscuit',
        maxTokenAge: '5 minutes',
        requiredClaims: ['exp', 'iat', 'tenant'],
      })
      if (typeof payload.tenant !== 'string' || payload.tenant === '') return null
      return {
        tenant: payload.tenant,
        ...(typeof payload.sub === 'string' ? { userId: payload.sub } : {}),
      }
    } catch {
      return null
    }
  },
})
```

The `authenticate` function of this snippet ran against tokens of this gem, with `jose` 6.3.1.
It accepted a good token. It refused an expired token, another secret and another audience.
`@biscuit-ts/server` does not depend on `jose`: add it to your Node app. The `createHandler`
call around the function is from the server README and did not run in that check.

Rules for the secret:

- Use 32 random bytes or more: `bin/rails secret` gives 64. A shorter secret is an error.
- Keep it in the credentials or a secret store. Give the same value to the Node process.
- Use it for this token only. Do not use `secret_key_base` or a Biscuit server secret.
- Call the server over HTTPS. A token is a bearer token: a copy works until it expires.

A person who has the secret can act as each tenant. Rotate it when a person leaves.

### Your own scheme

`auth` is a callable. It gets a `Biscuit::Request` (`operation`, `verb`, `url`) and returns a
Hash of headers. It runs for each request.

```ruby
config.biscuit.auth = ->(request) { { "x-api-key" => Rails.application.credentials.biscuit_key } }

Biscuit.client(auth: ->(_request) { { "authorization" => "Bearer #{session_token}" } })
```

## Errors

An answer that is not 2xx is an RFC 9457 problem. The `code` of the problem picks the class.

| Class                           | Code                                    | Status | More                         |
| ------------------------------- | --------------------------------------- | ------ | ---------------------------- |
| `Biscuit::InvalidInputError`    | `INVALID_INPUT`                         | 400    | `errors`: path and message   |
| `Biscuit::UnauthenticatedError` | `UNAUTHENTICATED`                       | 401    |                              |
| `Biscuit::RefusedError`         | `REFUSED`                               | 403    | The policy refused.          |
| `Biscuit::NoPolicyError`        | `NO_POLICY`                             | 403    | The server has no policy.    |
| `Biscuit::ForbiddenError`       | `FORBIDDEN`, `CSRF`, `SESSION_MISMATCH` | 403    | A check of the server.       |
| `Biscuit::NotFoundError`        | `NOT_FOUND`                             | 404    |                              |
| `Biscuit::NoConnectionError`    | `NO_CONNECTION`                         | 409    |                              |
| `Biscuit::NeedsReauthError`     | `NEEDS_REAUTH`                          | 409    | The person connects again.   |
| `Biscuit::RateLimitedError`     | `RATE_LIMITED`                          | 429    | `retry_after`, `rate_limit`  |
| `Biscuit::UpstreamError`        | `UPSTREAM`                              | 502    | `upstream_status`            |
| `Biscuit::ServerError`          | `CONFIG`, `INTERNAL`, each other 5xx    | 5xx    |                              |
| `Biscuit::ApiError`             | Each other code, or `"UNKNOWN"`         |        | The parent of the rows above |

Each has `status`, `code`, `problem` (the document, or `nil`) and `detail`. `code` is
`"UNKNOWN"` when the answer is not a problem document.

| Class                           | When                                            |
| ------------------------------- | ----------------------------------------------- |
| `Biscuit::ConnectionError`      | No answer: the connection failed.               |
| `Biscuit::TimeoutError`         | No answer in time. A `ConnectionError`.         |
| `Biscuit::InvalidResponseError` | A 2xx answer that is not the JSON of the route. |
| `Biscuit::ConfigurationError`   | A missing or wrong option. No request went out. |
| `Biscuit::TokenError`           | `Token#verify` refused a token.                 |
| `Biscuit::Error`                | The parent of each error of this gem.           |

```ruby
begin
  biscuit.actions.run("github.issues.create", input)
rescue Biscuit::NeedsReauthError, Biscuit::NoConnectionError
  redirect_to settings_connections_path
rescue Biscuit::RateLimitedError => e
  RetryJob.set(wait: e.retry_after || 60).perform_later(input)
rescue Biscuit::InvalidInputError => e
  render json: { errors: e.errors }, status: :unprocessable_entity
end
```

## Timeouts and retries

- `open_timeout` is 5 seconds. `read_timeout` and `write_timeout` are 30 seconds.
- The client sends a **read** again: each `GET`, and `POST /query`.
- It sends it again after a connection failure, a timeout, a 502, a 503, a 504 or a 429.
- `retries` is 2: three tries at most. `retries: 0` turns this off.
- The wait grows: about 0.25 seconds, then 0.5 seconds, with jitter. `max_backoff` is 5 seconds.
- A 429 waits for `Retry-After`. When that is longer than `max_backoff`, the client raises.

The client **never** sends a write again by itself:

- `actions.run`: the action can be a write. After a timeout, the action may have run.
- `approvals.approve`, `approvals.reject`.
- `connections.start`, `connections.create_with_token`, `connections.remove`.

After a timeout of a write, read the state before you try again. `net/http` also sends some
requests again by itself. The client turns that off.

## Webhooks

The Node web process receives each webhook, at `<base path>/webhooks/:connector`. A signature
covers the exact bytes of the body, and the connector checks it there. Do not route webhooks
through Rails. This gem has no receiver and no method for that route.

`connectors.list` gives the `webhookUrl` of each connector. Register that URL with the service.

## The OAuth flow

`connections.start` answers `{ "url" => … }`. The answer also sets a cookie that holds the
OAuth state. The callback of the Node process compares that cookie with the browser.

A call from Rails does not give that cookie to the browser, so the callback refuses the flow.
Let the browser call `POST /connections/:connector/start` on the Node process. The Ember addon
and the TypeScript client do that. Use `connections.start` from Rails only when the Node
process keeps the state in its own `session` hooks.

`connections.create_with_token` has no such limit. `connections.callback_url` gives the
redirect URL to register with the service.

## Not in this gem

- A reverse-proxy mount of the Node process in the Rails routes. Route `/biscuit` to the Node
  process in your proxy or load balancer.
- Webhook receivers.
- A method for the callback route and for the webhook route. A service calls those.
- Connectors, the mirror store, the policy and the MCP endpoint. They are in the Node process.
- An async client.

## Security rules

- **No token in a log.** The client writes no log. `inspect` of the client, the token signer
  and the configuration shows no secret and no header.
- **No token in an error.** An error holds the problem of the server and the operation name.
- **Fail closed.** No tenant: an error, and no request. No secret: an error.
- **The tenant comes from your code.** It never comes from the params of a request.
- **Never give the approve route to an agent.** `approvals.approve` is for a person.

## Develop

```bash
bundle config set --local path vendor/bundle
bundle install
bundle exec rspec
bundle exec rubocop
bundle exec steep check
```

`sh ruby/check.sh` runs the three checks.

The specs start a local WEBrick server. It finds the operation of each request in
`packages/server/openapi.json`, and answers with a fixture. No spec calls a real server.

- `spec/biscuit/contract_spec.rb` walks the OpenAPI document. It fails when the document has a
  route that the client does not know, and when a fixture does not fit a schema.
- `spec/fixtures/responses.json` is synthetic. It is built by hand from the schemas of the
  OpenAPI document. `biscuit-django` holds the same file.
