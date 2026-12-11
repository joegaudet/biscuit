# biscuit-django

A thin Django client of the [Biscuit](https://ember-workbench.dev/biscuit/) server.

Biscuit runs in a Node web process ([`@biscuit-ts/server`](../../packages/server/README.md)).
That process holds the connectors, the tokens and the policy. This package calls its HTTP API
from a Django app: run an action, query the mirror, read approvals and connections.

- `BiscuitClient`: one method for each route of the API.
- `Token`: a short-lived signed token that tells the server who the caller is.
- The `BISCUIT` setting, `get_client(request)` and `client_for(tenant, user_id)`.
- A system check of the setting, when `biscuit_django` is in `INSTALLED_APPS`.

The package does not run a connector. It does not receive webhooks. It keeps no token of a
service.

Python 3.11 or later. Django 4.2 or later. The client uses `urllib` of Python and has no other
dependency. It is typed (`py.typed`).

> **The name is not confirmed.** The package is not published. PyPI had no `biscuit-django`
> and no `biscuit_django` on 2026-12-11. PyPI has a `biscuit` package from another author.
> The sibling gem is `biscuit-ts-rails`, because `biscuit-rails` is taken on RubyGems.

## Contents

- [Install](#install)
- [Configure](#configure)
- [Use it in a view](#use-it-in-a-view)
- [Use it in a job](#use-it-in-a-job)
- [The client](#the-client)
- [The result of a run](#the-result-of-a-run)
- [The caller](#the-caller)
- [Errors](#errors)
- [Timeouts and retries](#timeouts-and-retries)
- [Webhooks](#webhooks)
- [The OAuth flow](#the-oauth-flow)
- [Not in this package](#not-in-this-package)
- [Security rules](#security-rules)
- [Develop](#develop)

## Install

```bash
pip install biscuit-django
```

```python
INSTALLED_APPS = [..., "biscuit_django"]  # optional: adds the system check
```

## Configure

```python
# settings.py
BISCUIT = {
    "base_url": "https://app.example.com/biscuit",  # with the base path
    "secret": os.environ["BISCUIT_CLIENT_SECRET"],
    "tenant_of": "myapp.biscuit.tenant_of",
}
```

```python
# myapp/biscuit.py
def tenant_of(request):
    user = request.user
    return str(user.organization_id) if user.is_authenticated else None
```

| Key                                 | Meaning                                                           |
| ----------------------------------- | ----------------------------------------------------------------- |
| `base_url`                          | Required. The URL of the Biscuit API, with the base path.         |
| `secret`                            | The secret of the caller tokens. 32 bytes or more.                |
| `tenant_of`                         | `(request) -> tenant`. `get_client` needs it.                     |
| `user_id_of`                        | `(request) -> user id or None`. Default: `request.user.pk`.       |
| `audience`, `token_ttl`             | The `aud` claim (`"biscuit"`) and the lifetime in seconds (`60`). |
| `auth_for`                          | `(request) -> auth callable`. See [The caller](#the-caller).      |
| `timeout`                           | Seconds, for the connection and for each read. Default: 30.       |
| `retries`, `backoff`, `max_backoff` | See [Timeouts and retries](#timeouts-and-retries).                |
| `headers`                           | Headers of each request.                                          |

A text value of `tenant_of`, `user_id_of` or `auth_for` is a dotted import path. You can also
give the callable. An unknown key is an error.

## Use it in a view

```python
from biscuit_django import NeedsReauthError, get_client


def create_issue(request):
    client = get_client(request)
    try:
        result = client.actions.run(
            "github.issues.create", {"repo": "acme/app", "title": request.POST["title"]}
        )
    except NeedsReauthError:
        return redirect("settings-connections")
    if result.pending:
        return JsonResponse({"approval": result.approval["id"]}, status=202)
    return JsonResponse(result.output)
```

`get_client(request)` gives a client for the caller of the request. Each request makes one.
The tenant comes from `tenant_of`. The user id comes from `request.user`.

With no tenant, `get_client` raises `ConfigurationError`. The client never guesses a tenant.

## Use it in a job

```python
from biscuit_django import client_for


def sync_issues(organization_id: str) -> None:
    client = client_for(organization_id)
    page = client.query({"type": "issue", "where": {"state": "open"}, "limit": 50})
    for record in page["records"]:
        ...
```

`client_for(tenant, user_id=None, claims=None)` signs a token for each request.
`client_for(auth=callable)` uses your own headers. `client_for()` sends no caller.

## The client

An answer is the parsed JSON of the server. The keys keep the names of the API:
`approval["connectionId"]`, not `connection_id`. `biscuit_django.types` has a `TypedDict` for
each shape. The shapes are in [`openapi.json`](../../packages/server/openapi.json).

| Method                                                                       | Route                                     |
| ---------------------------------------------------------------------------- | ----------------------------------------- |
| `health()`                                                                   | `GET /health`                             |
| `openapi()`                                                                  | `GET /openapi.json`                       |
| `connectors.list()`                                                          | `GET /connectors`                         |
| `actions.list(connector=, risk=, search=, limit=, cursor=)`                  | `GET /actions`                            |
| `actions.all(connector=, risk=, search=, limit=)`                            | `GET /actions`, each page                 |
| `actions.get(name)`                                                          | `GET /actions/:name`                      |
| `actions.run(name, input=None, connection_id=None)`                          | `POST /actions/:name/run`                 |
| `query(query)`                                                               | `POST /query`                             |
| `records.get(ref)`                                                           | `GET /records/:connector/:type/:id`       |
| `records.links(ref)`                                                         | `GET /records/:connector/:type/:id/links` |
| `approvals.list(state=)`                                                     | `GET /approvals`                          |
| `approvals.get(id)`                                                          | `GET /approvals/:id`                      |
| `approvals.approve(id)`                                                      | `POST /approvals/:id/approve`             |
| `approvals.reject(id, reason=None)`                                          | `POST /approvals/:id/reject`              |
| `connections.list(connector=)`                                               | `GET /connections`                        |
| `connections.get(id)`                                                        | `GET /connections/:id`                    |
| `connections.start(connector, kind=, settings=)`                             | `POST /connections/:connector/start`      |
| `connections.callback_url(connector)`                                        | The URL of the callback. Do not fetch it. |
| `connections.create_with_token(connector, token=, kind=, extra=, settings=)` | `POST /connections/:connector/token`      |
| `connections.remove(id)`                                                     | `DELETE /connections/:id`                 |

- Each keyword is optional, except `token=`.
- `actions.all` is a generator over each page.
- A `ref` is `{"connector": …, "type": …, "id": …}`.
- `records.get` gives `None` for a 404. Each other answer that is not 2xx raises.
- A `query` is a dict with the keys of the API: `type`, `shared`, `where`, `search`, `ids`,
  `linkedTo`, `updatedSince`, `connectors`, `limit`, `cursor`, `order`.
- A path part is URL-encoded for you: the record id `a/b` goes out as `a%2Fb`.
- Each connector of `connectors.list` has `nativeTypes`: a list of `{"name", "title", "shared"}`.
  `shared` is the shared type of the native type. It is absent when there is none.
- `settings=` is a dict of non-secret settings of one connection, for example a base URL.
  The server answers 403 (`ForbiddenError`) unless its `canSetConnectionSettings` hook allows
  them. Put a secret in `extra=`, never in `settings=`.

```python
client.connections.create_with_token(
    "github", token=token, settings={"baseUrl": "https://ghe.example.com/api/v3"}
)
```

```python
from biscuit_django import BiscuitClient, Token

client = BiscuitClient(
    "https://app.example.com/biscuit",
    auth=Token(secret).auth(tenant="acme", user_id="42"),
    timeout=10,
)
for action in client.actions.all(connector="github", risk="read"):
    print(action["name"])
```

`BiscuitClient` and `Token` need no Django settings.

The client is sync. In an async view, call it with `sync_to_async` or `asyncio.to_thread`.

## The result of a run

`actions.run` gives a `RunDone` or a `RunPending`. Both are frozen dataclasses.

| Value        | When                                | Fields                              |
| ------------ | ----------------------------------- | ----------------------------------- |
| `RunDone`    | 200: the action ran.                | `output`, `rate_limit` (or `None`)  |
| `RunPending` | 202: the action waits for a person. | `approval`: the Approval, as a dict |

Both have `status` (`"done"` or `"pending"`), `done` and `pending`. Both match a pattern:

```python
match client.actions.run("slack.chat.postMessage", {"channel": "C1", "text": "Hi"}):
    case RunDone(output=output):
        ts = output["ts"]
    case RunPending(approval=approval):
        ask_for_approval(approval["id"])
```

A pending run is not an error. A refused run raises `RefusedError`.

## The caller

The Node process decides who the caller is. Its `authenticate(request)` hook reads each request
and returns `{ tenant, userId }`. This package adds the headers that your hook expects.

### A signed token

The default is a JWT with HMAC-SHA256 (HS256). Django and Node share one secret.

```python
token = Token(secret)  # audience="biscuit", ttl=60
token.sign(tenant="acme", user_id="42")  # "eyJhbGciOiJIUzI1NiIs…"
```

| Claim        | Value                                         |
| ------------ | --------------------------------------------- |
| `tenant`     | The tenant. Required.                         |
| `sub`        | The user id, as text. Absent for a tenant.    |
| `aud`        | `"biscuit"`, or the `audience` key.           |
| `iat`, `exp` | The time of the request, and 60 seconds more. |
| `claims`     | The `claims` dict, when you give one.         |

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

The `authenticate` function of this snippet ran against tokens of this package, with `jose`
6.3.1. It accepted a good token. It refused an expired token and another secret.
`@biscuit-ts/server` does not depend on `jose`: add it to your Node app. The `createHandler`
call around the function is from the server README and did not run in that check.

Rules for the secret:

- Use 32 random bytes or more: `secrets.token_urlsafe(48)`. A shorter secret is an error.
- Keep it in the environment or a secret store. Give the same value to the Node process.
- Use it for this token only. Do not use `SECRET_KEY` or a Biscuit server secret.
- Call the server over HTTPS. A token is a bearer token: a copy works until it expires.

A person who has the secret can act as each tenant. Rotate it when a person leaves.

### Your own scheme

`auth` is a callable. It gets a `biscuit_django.Request` (`operation`, `method`, `url`) and
returns a mapping of headers. It runs for each request.

```python
client = BiscuitClient(url, auth=lambda request: {"x-api-key": key})
```

For `get_client`, set `auth_for`. It gets the Django request and returns the `auth` callable:

```python
def auth_for(request):
    session_token = request.session["biscuit_token"]
    return lambda _: {"authorization": f"Bearer {session_token}"}
```

## Errors

An answer that is not 2xx is an RFC 9457 problem. The `code` of the problem picks the class.

| Class                  | Code                                    | Status | More                         |
| ---------------------- | --------------------------------------- | ------ | ---------------------------- |
| `InvalidInputError`    | `INVALID_INPUT`                         | 400    | `errors`: path and message   |
| `UnauthenticatedError` | `UNAUTHENTICATED`                       | 401    |                              |
| `RefusedError`         | `REFUSED`                               | 403    | The policy refused.          |
| `NoPolicyError`        | `NO_POLICY`                             | 403    | The server has no policy.    |
| `ForbiddenError`       | `FORBIDDEN`, `CSRF`, `SESSION_MISMATCH` | 403    | A check of the server.       |
| `NotFoundError`        | `NOT_FOUND`                             | 404    |                              |
| `NoConnectionError`    | `NO_CONNECTION`                         | 409    |                              |
| `NeedsReauthError`     | `NEEDS_REAUTH`                          | 409    | The person connects again.   |
| `RateLimitedError`     | `RATE_LIMITED`                          | 429    | `retry_after`, `rate_limit`  |
| `UpstreamError`        | `UPSTREAM`                              | 502    | `upstream_status`            |
| `ServerError`          | `CONFIG`, `INTERNAL`, each other 5xx    | 5xx    |                              |
| `ApiError`             | Each other code, or `"UNKNOWN"`         |        | The parent of the rows above |

Each has `status`, `code`, `problem` (the document, or `None`) and `detail`. `code` is
`"UNKNOWN"` when the answer is not a problem document.

| Class                    | When                                             |
| ------------------------ | ------------------------------------------------ |
| `BiscuitConnectionError` | No answer: the connection failed.                |
| `BiscuitTimeoutError`    | No answer in time. A `BiscuitConnectionError`.   |
| `InvalidResponseError`   | A 2xx answer that is not the JSON of the route.  |
| `ConfigurationError`     | A missing or wrong setting. No request went out. |
| `TokenError`             | `Token.verify` refused a token.                  |
| `BiscuitError`           | The parent of each error of this package.        |

## Timeouts and retries

- `timeout` is 30 seconds. `urllib` uses it for the connection and for each read.
- The client sends a **read** again: each `GET`, and `POST /query`.
- It sends it again after a connection failure, a timeout, a 502, a 503, a 504 or a 429.
- `retries` is 2: three tries at most. `retries=0` turns this off.
- The wait grows: about 0.25 seconds, then 0.5 seconds, with jitter. `max_backoff` is 5 seconds.
- A 429 waits for `Retry-After`. When that is longer than `max_backoff`, the client raises.

The client **never** sends a write again by itself:

- `actions.run`: the action can be a write. After a timeout, the action may have run.
- `approvals.approve`, `approvals.reject`.
- `connections.start`, `connections.create_with_token`, `connections.remove`.

After a timeout of a write, read the state before you try again.

The client does not follow a redirect: the caller headers never go to another URL. `urllib`
reads the proxy variables of the environment (`HTTPS_PROXY`, `NO_PROXY`).

## Webhooks

The Node web process receives each webhook, at `<base path>/webhooks/:connector`. A signature
covers the exact bytes of the body, and the connector checks it there. Do not route webhooks
through Django. This package has no receiver and no method for that route.

`connectors.list()` gives the `webhookUrl` of each connector. Register that URL with the
service.

## The OAuth flow

`connections.start` answers `{"url": …}`. The answer also sets a cookie that holds the OAuth
state. The callback of the Node process compares that cookie with the browser.

A call from Django does not give that cookie to the browser, so the callback refuses the flow.
Let the browser call `POST /connections/:connector/start` on the Node process. The Ember addon
and the TypeScript client do that. Use `connections.start` from Django only when the Node
process keeps the state in its own `session` hooks.

`connections.create_with_token` has no such limit. `connections.callback_url` gives the
redirect URL to register with the service.

## Not in this package

- A reverse-proxy view of the Node process in the Django URLs. Route `/biscuit` to the Node
  process in your proxy or load balancer.
- Webhook receivers.
- A method for the callback route and for the webhook route. A service calls those.
- Connectors, the mirror store, the policy and the MCP endpoint. They are in the Node process.
- An async client. `urllib` is sync, so an async client needs another HTTP library.
- Models and migrations. The package stores nothing.

## Security rules

- **No token in a log.** The client writes no log. `repr` of the client and of the token signer
  shows no secret and no header.
- **No token in an error.** An error holds the problem of the server and the operation name.
- **Fail closed.** No tenant: an error, and no request. No secret: an error.
- **The tenant comes from your code.** It never comes from the query or the body of a request.
- **Never give the approve route to an agent.** `approvals.approve` is for a person.

## Develop

```bash
uv sync
uv run pytest
uv run ruff check
uv run ruff format --check
uv run mypy
```

`sh python/check.sh` runs the four checks.

The tests start a local `http.server`. It finds the operation of each request in
`packages/server/openapi.json`, and answers with a fixture. No test calls a real server.

- `tests/test_contract.py` walks the OpenAPI document. It fails when the document has a route
  that the client does not know, and when a fixture does not fit a schema.
- `tests/fixtures/responses.json` is synthetic. It is built by hand from the schemas of the
  OpenAPI document. `biscuit-ts-rails` holds the same file, and a test compares the two.
