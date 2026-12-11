# @biscuit-ts/benchdog

The [Benchdog](https://ember-workbench.dev/benchdog/) connector of Biscuit.
Benchdog is a feature flag service that a host app mounts as a library.
This connector lets an agent read and change flags, and it mirrors the flags of each environment.

```ts
import { createBiscuit } from '@biscuit-ts/core'
import { createBenchdog } from '@biscuit-ts/benchdog'

const biscuit = createBiscuit({
  connectors: [createBenchdog({ dashboardUrls: ['https://app.example.com/benchdog'] })],
  settings: {
    benchdog: {
      baseUrl: 'https://app.example.com/benchdog/api',
      dashboardUrl: 'https://app.example.com/benchdog',
    },
  },
  store,
  policy,
  secrets,
})

await biscuit.connections.createWithToken('benchdog', {
  caller: admin,
  credentials: { accessToken: tokenThatTheHostAppAccepts },
})
```

`benchdog` is the same connector with no dashboard URL. It has no `references`.

## What the host app must do

Benchdog has no API keys and no OAuth. The host app mounts the admin API (`createAdminApi`).
Its `authenticate(request)` function decides who each request is.

- **Accept the token.** The connector sends the pasted token as `Authorization: Bearer <token>`.
  The `authenticate` function of the host app must accept that token and return a user.
  Biscuit cannot make this token. Benchdog cannot make it.
- **Give the user roles.** `roleFor(user, environment)` must give that user a role.
  `viewer` reads. `editor` writes. `approver` decides approvals. `admin` does all.
  The connector skips an environment where the user has no role.
- **Say where the API is.** Set the setting `baseUrl` to the mount URL of the admin API.
- **Send the audit webhook (optional).** Wrap the flag store with
  `withAuditSinks(store, [webhookSink({ url, secret })])`.
  The URL is `<your Biscuit webhook route>/benchdog?account=<account>`.
  The account is the host and the path of `baseUrl`, for example `app.example.com/benchdog/api`.
  Give Biscuit the same secret under the name `webhookSecret`.

Settings (`createBiscuit({ settings: { benchdog: { … } } })`):

| Setting         | Default         | Meaning                                                         |
| --------------- | --------------- | --------------------------------------------------------------- |
| `baseUrl`       | none (required) | The mount URL of the admin API.                                 |
| `dashboardUrl`  | none            | The URL of the dashboard. It gives each flag record its `url`.  |
| `authHeader`    | `authorization` | The header that takes the token.                                |
| `authScheme`    | `Bearer`        | The word before the token. `''` sends the token alone.          |
| `backfillDays`  | `90`            | How far back the audit backfill reads. `0` reads the whole log. |
| `auditPageSize` | `200`           | The page size of an audit read, from 1 to 500.                  |

`identify` calls `GET /me`. It stores the base URL, the header and the roles in `connection.meta`.
The account of the connection is the Benchdog host, not the user.
Credentials with `extra.baseUrl` use that URL in place of the setting.

One runtime can hold connections to more than one Benchdog. Pass the settings of one
connection when you connect:

```ts
await biscuit.connections.createWithToken('benchdog', {
  caller,
  credentials: { accessToken },
  settings: { baseUrl: 'https://staging.example.com/benchdog/api' },
})
```

The settings of the connection go over the connector settings. Each setting of the table can
be there, but `identify` reads only `baseUrl`, `dashboardUrl`, `authHeader` and `authScheme`.
The sync reads `backfillDays` and `auditPageSize` from the connector settings only.
Do not put a secret in these settings.

Each request has the header `x-benchdog-source: external`.
Benchdog 725d9ea trusts only `dashboard` and `cli` in that header, so its audit log says `api`.

## Actions

72 actions: 59 from `spec/openapi.yaml` of Benchdog and 13 hand-written.

| Risk          | Count | Which                                                                                                                |
| ------------- | ----- | -------------------------------------------------------------------------------------------------------------------- |
| `read`        | 46    | Each GET, and `benchdog.authz.explain` (a POST that changes nothing).                                                |
| `write`       | 14    | Approval decisions, guards, metrics, Observe config, authz roles and grants, issue state.                            |
| `public`      | 6     | `flags.put`, `flags.kill`, `flags.promote`, `segments.put`, `observe.putExperiment`, `authz.inviteUser`.             |
| `destructive` | 6     | `flags.delete`, `segments.delete`, `guards.delete`, `observe.deleteSubject`, `authz.deleteRole`, `authz.removeUser`. |

The risk rule: a change that the end users of an environment see is `public`. A delete is
`destructive`. A decision on an approval is `write`.

46 actions are reviewed (`generated: false`). `src/overrides.ts` holds the reviewed texts.
`codegen/biscuit.codegen.ts` holds the names and the risks.

```ts
const { etag, flag } = await run('benchdog.flags.get', { env: 'staging', key: 'dark-mode' })

const out = await run('benchdog.flags.put', {
  env: 'production',
  key: 'dark-mode',
  ifMatch: etag,
  flag: { ...flag, enabled: true },
  reason: 'Launch dark mode',
})
// { applied: true, result: flag, etag }
// or { applied: false, benchdogApproval: { id, state: 'pending', … }, note }
```

- **Reason.** Each write of a flag or a segment needs a `reason`. Benchdog puts it in its audit log.
- **ETag.** `flags.get` and `flags.list` return `{ etag, flag }` and `{ etag, flagSet }`.
  Pass the `etag` as `ifMatch`. Benchdog answers 412 when the flag set changed.
- **Two kinds of approval.** The policy of the host app can hold a write for a Biscuit approval.
  A protected Benchdog environment then also holds the change for a Benchdog approval.
  `applied: false` and `benchdogApproval` show the second kind. A second person must decide it.
- **The kill switch** never waits for a Benchdog approval.

### Routes that the OpenAPI document does not list

The Benchdog code has routes that `spec/openapi.yaml` does not list. 13 have a hand-written
action, read from the route table of `packages/admin-api/src/index.ts` at commit 725d9ea:
`observe.listIssues`, `getIssue`, `setIssueState`, `listSourceMapReleases`, `listCodeReleases`,
`getRelease`, `putRelease`, `getAlerts`, `putAlertRule`, `listReplays`, `getReplayTraces`,
`getReplayErrors` and `getAiUsage`. No schema checks them.
`observe.getAlerts` removes the signing secret of each webhook channel from its output.

### Routes with no action

`connector.skipped` gives the reason of each:

| Route                                        | Reason                                                            |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `POST /cron/schedules`                       | Needs the cron secret of the host. Not for agents.                |
| `POST /cron/rollouts`                        | The same.                                                         |
| `POST /observe/experiments/check`            | The same.                                                         |
| `GET /stream`                                | A server-sent event stream that does not end.                     |
| `POST /observe/consent`                      | A browser SDK route for the actor of the browser.                 |
| `POST /observe/identify`                     | The same.                                                         |
| `PUT /observe/alerts/channels/{id}`          | Not in the OpenAPI document. The response holds a signing secret. |
| `POST /observe/alerts/test`                  | Not in the OpenAPI document. It sends a test alert out.           |
| `POST /observe/alerts/check`                 | Not in the OpenAPI document. Needs the cron secret.               |
| `PUT /observe/releases/{release}/sourcemaps` | Not in the OpenAPI document. It uploads a source map file.        |
| `GET /observe/replays/{replayId}`            | Not in the OpenAPI document. Up to 20 MB of replay events.        |

### Regenerate

`schema/` is a copy of `spec/` of Benchdog (spec version 1, commit 725d9ea).

```sh
pnpm --filter @biscuit-ts/benchdog run codegen
pnpm --filter @biscuit-ts/benchdog run codegen:check
```

## The mirror

| Type          | Id                     | Source                                |
| ------------- | ---------------------- | ------------------------------------- |
| `environment` | `<name>`               | `GET /environments`                   |
| `flag`        | `<environment>/<key>`  | The flag set, then the audit entries. |
| `segment`     | `<environment>/<name>` | The flag set, then the audit entries. |
| `audit_entry` | `<environment>/<seq>`  | `GET /environments/{env}/audit`       |
| `approval`    | The id of Benchdog     | `GET /environments/{env}/approvals`   |

`scope` is the environment. Benchdog gives a user one role for each environment.

No type maps onto a shared type.

- A flag is not a `work-item`. The states `open` and `done` describe progress of work.
  `enabled` is a switch: a killed flag and a flag that never launched would both read `done`.
  One flag key also gives one record for each environment, so a count of work items would be wrong.
- An audit entry is not a `message`. Nobody wrote it to somebody.
- The actor of an entry has only an id and a name of the host app. The connector makes no `person`.

A flag has no time of change. `updatedAt` comes from the audit entry that changed it.
A flag from the backfill has no `updatedAt`.

## Sync

The audit log is the change feed.

| Resource       | Backfill                                             | Poll                                                     |
| -------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| `environments` | One read.                                            | One read each hour.                                      |
| `flags`        | The flag set of each environment, one for each page. | The audit entries after the last `seq`, each 60 seconds. |
| `audit`        | The audit log, newest first, back to `backfillDays`. | The audit entries after the last `seq`, each 60 seconds. |
| `approvals`    | The pending requests of each environment.            | The same, each 300 seconds.                              |

- A poll with no news costs one small request for each environment and resource.
- `flags` applies each entry in `seq` order. `after` is the new flag: an upsert.
  A delete entry removes the record. An entry with no state gives a `refetch` of the flag.
- A poll reads at most 20 pages of new entries for one environment. With more, it reads the
  whole flag set. A flag that was deleted in the part that it did not read stays in the mirror.
- Benchdog lists only pending approvals. When one leaves the list, the mirror drops it.

## Webhooks

`webhookSink` of Benchdog posts each audit entry with
`x-benchdog-signature: sha256=<hex HMAC-SHA256 of the body>`.

- `verify` checks the signature over the raw body in constant time. The secret is `webhookSecret`.
- The scheme has no timestamp. A replay of an old delivery has a valid signature.
  The delivery id (`<environment>:<seq>:<hash>`) drops a resend.
- The entry names no account. The webhook URL must carry `?account=<account>`.
  A delivery with no `account` gets `200 Ignored`.
- `changes` gives the `audit_entry` and the change of its flag or segment.

## References

The dashboard URL of a flag is `<dashboard>/#/flags/<key>`. The URL names no environment.
`createBenchdog({ dashboardUrls, linkEnvironment })` links such a URL to the flag in
`linkEnvironment` (default `production`). The default `benchdog` connector has no reference,
because a `Reference` cannot read a setting.

## Rate limits

Benchdog sets no rate-limit header. `rateLimit` reads `Retry-After` of a 429 or a 503.

## What the connector cannot do today

- It cannot get a token. The host app must issue one and accept it.
- It cannot read one approval by id, or a decided approval. Benchdog has no route for that.
- It cannot read a segment alone. It reads the flag set.
- It cannot give a flag URL an environment. The dashboard keeps the environment in its session.
- It cannot run the cron routes or read the event stream. See the table above.
- It cannot check the hand-written actions against a schema. Benchdog publishes none for them.
- It was never run against a live Benchdog host. Each test uses a fake service.
