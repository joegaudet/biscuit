# @biscuit-ts/linear

The Linear connector of Biscuit.

- 511 actions: one for each query and mutation of the Linear GraphQL schema.
- 41 of them are reviewed by hand, with documents that select the related objects.
- A mirror of issues, comments, projects, teams, users, cycles, labels and workflow states.
- Webhooks, OAuth 2 for a person and for an app, and pasted API keys.

```ts
import { createBiscuit } from '@biscuit-ts/core'
import { linear } from '@biscuit-ts/linear'

const biscuit = createBiscuit({ connectors: [linear], store, secrets, policy })
await biscuit.run('linear.issue.create', { input: { teamId, title: 'Bug' } }, caller)
```

Node 22.12 or later. ESM only.

**No one tested this connector against the live service.** The schema and the webhook
signature come from vendor files. The other facts come from the docs: see
[What is not verified](#what-is-not-verified).

## What the host app must register

Make an OAuth application in Linear (Settings, API, OAuth applications). Give Biscuit these
secrets for the connector `linear`:

| Secret          | Value                                       |
| --------------- | ------------------------------------------- |
| `clientId`      | The client id of the OAuth application.     |
| `clientSecret`  | The client secret of the OAuth application. |
| `signingSecret` | The signing secret of the webhook.          |

- **Redirect URL.** The URL that your app passes as `redirectUri` to `connections.start`.
- **Scopes.** The connector asks for `read` and `write`. Linear also has `issues:create`,
  `comments:create` and `admin`.
- **Webhook URL.** The route that calls `biscuit.webhook('linear', request)`.
- **Webhook events.** Issues, Comments, Projects, Cycles, Issue labels and Users.
- With a pasted API key and no OAuth application, make the webhook in Settings, API, Webhooks.

One signing secret serves each workspace. `WebhookSpec.verify` gets no connection, so the
connector cannot read a secret for each workspace.

## Connect

`linear.auth` has four specs. The order is fixed: a stored connection points at its spec.

| Index | Type     | Kind      | Use                                                             |
| ----- | -------- | --------- | --------------------------------------------------------------- |
| 0     | `oauth2` | `user`    | A person approves the app. The token acts as that person.       |
| 1     | `oauth2` | `install` | An admin installs the app with `actor=app`. It acts as the app. |
| 2     | `token`  | `install` | A pasted API key that serves the workspace.                     |
| 3     | `token`  | `user`    | A pasted API key of one person.                                 |

```ts
const { url, state } = await biscuit.connections.start('linear', {
  caller,
  redirectUri,
  kind: 'install',
})
await biscuit.connections.createWithToken('linear', {
  caller,
  credentials: { accessToken: apiKey },
})
```

The account of a connection is the id of the workspace. `meta` holds `urlKey`, `viewerId`,
`viewerName` and `appActor`.

`authorize` sends an API key as `Authorization: <key>` and an OAuth token as
`Authorization: Bearer <token>`. It decides in this order: the `lin_api_` prefix, the
`lin_oauth_` prefix, the token type `bearer`, then the auth spec of the connection.

## Actions

`pnpm --filter @biscuit-ts/linear run codegen` reads the schema file and writes
`src/.generated`. The config is `biscuit.codegen.json`. A test runs the `--check` mode when the
schema file is present. Set `BISCUIT_SCHEMAS` to the folder of the schemas.

`src/actions.ts` then makes the manifest from the generated data:

1. It takes each secret field out of the documents: `calendarHash`, `secret`, `clientSecret`
   and `webhookSecret`.
2. It sets the risk of each mutation with the rules of `riskOf` in `src/overrides.ts`.
3. It applies the reviewed overrides of the same file. Each gets `generated: false`.

| Risk          | Actions | Rule                                                                     |
| ------------- | ------- | ------------------------------------------------------------------------ |
| `read`        | 167     | Each query.                                                              |
| `write`       | 229     | Each other mutation.                                                     |
| `destructive` | 94      | A delete, remove, archive or purge name. Also sign-out, suspend, rotate. |
| `public`      | 21      | Comments, status updates, reactions, agent posts, invites, shares.       |

Seven mutations have no action: `linear.skipped` gives the reason for each. Four sign a person
in. Three return a new secret.

The reviewed actions: `linear.issues.list`, `linear.issue.get`, `linear.searchIssues.get`,
`linear.issue.create`, `linear.issue.update`, `linear.comment.create`, `linear.comments.list`,
`linear.projects.list`, `linear.project.updateCreate`, `linear.workflowStates.list` and 31 more.
To change the status of an issue, call `linear.issue.update` with `input.stateId`.

```ts
for await (const page of paginate(biscuit.action('linear.issues.list'), context, { first: 50 })) {
  // page.nodes: issues with state, team, assignee, labels, project and cycle
}
```

## The mirror

| Native type      | Shared type                  | Record id        | `scope`                          |
| ---------------- | ---------------------------- | ---------------- | -------------------------------- |
| `issue`          | `work-item`, kind `issue`    | The key `ENG-42` | The team id                      |
| `comment`        | `message`, thread: the issue | The UUID         | The team id of the issue         |
| `project`        | `work-item`, kind `project`  | The UUID         | The team id, or the ids with `,` |
| `user`           | `person`                     | The UUID         | `workspace`                      |
| `team`           | none                         | The UUID         | The team id                      |
| `cycle`          | none                         | The UUID         | The team id                      |
| `issue_label`    | none                         | The UUID         | The team id, or `workspace`      |
| `workflow_state` | none                         | The UUID         | The team id                      |

- **The id of an issue record is its key, not its UUID.** A URL holds the key, so a link can
  point at the record. `data.id` holds the UUID. Linear accepts both in `issue(id:)`.
- An issue gets a new key when it moves to another team. The connector then deletes the record
  of each earlier key.
- The shared state comes from the `type` of the workflow state: `started` is `in-progress`,
  `completed` is `done`, `canceled` is `cancelled`, each other type is `open`.
- A project is a work item of kind `project`. It has a title, a state, a lead and dates, so it
  reads well next to issues. Filter with `where: { kind: 'issue' }` to leave projects out.
- A project of two or more teams has a scope that no single team opens. Name that scope in
  your policy, or use `'all'`.
- A comment that is not on an issue has no scope.
- A trashed issue or project has `deleted: true`. An archived one stays, with `archivedAt`.
- The labels of an issue are in `data.labels` and in `shared.labels`.

Each `to…` function reads the GraphQL shape and the webhook shape and returns one shape:
`toIssue`, `toComment`, `toProject`, `toTeam`, `toUser`, `toCycle`, `toLabel`,
`toWorkflowState`. Each `…Record` function is pure: `issueRecord(toIssue(node))`.

## Sync

Eight resources: `teams`, `users`, `workflow-states`, `labels`, `cycles`, `projects`, `issues`
and `comments`. Each reads with `first` and `after`, `orderBy: updatedAt`, newest first.

- **Backfill.** `issues` and `comments` read the last `backfillDays` days of changes
  (default 90). The other lists are small and have no limit.
- **Resume.** The cursor holds the filter and the Relay cursor. A pass that stops goes on from
  the same page.
- **Poll.** The next pass reads `filter: { updatedAt: { gt: <newest time of the last pass> } }`.
- A poll does not see a hard delete. The `remove` webhook does.

Settings, in `createBiscuit({ settings: { linear: { … } } })`:

| Setting           | Default | Meaning                                                   |
| ----------------- | ------- | --------------------------------------------------------- |
| `backfillDays`    | 90      | Days of the first sync of issues and comments. `0`: all.  |
| `pageSize`        | 50      | Records in a page, 100 at most. Linear limits complexity. |
| `includeArchived` | `false` | The first sync also reads archived records.               |

## Webhooks

- **Signature.** The header `linear-signature` is the hex HMAC-SHA256 of the raw body. The
  compare is constant-time.
- **Replay.** `webhookTimestamp` of the body must be within 60 seconds of now.
- **Delivery id.** The header `linear-delivery`, or else a hash of the body.
- **Account.** `organizationId` of the body.
- **Changes.** `Issue`, `Comment`, `Project`, `Cycle`, `IssueLabel` and `User`. A create or an
  update is an upsert from the body, with no request. A `remove` is a delete.

Each connection of the workspace gets each event. A person's connection can so hold records of
a private team. The `scope` is the team id: your policy decides who sees them.

## References

`linear` finds issue URLs: `https://linear.app/<workspace>/issue/ENG-42/…`.

A bare key such as `ENG-42` looks like `UTF-8`. A `Reference` cannot read the teams of the
mirror, so the host app names the keys:

```ts
import { createLinear } from '@biscuit-ts/linear'

const linear = createLinear({ teamKeys: ['ENG', 'OPS'] })
```

## Rate limits

`rateLimit` reads `X-RateLimit-Requests-*` and `X-RateLimit-Complexity-*`. It returns the one
with the smaller part left.

Linear answers a spent limit with HTTP 400 and a GraphQL error with the code `RATELIMITED`, not
with a 429. `classify` is the `Connector.classify` of this connector. It names that response a
rate limit. The HTTP client of core then treats it as it treats a 429, for each action and each
sync request:

- It waits until the reset time of the header, when that is 30 seconds away or less. With no
  reset header it backs off. Then it tries again, three times at most.
- For a longer wait, or after the retries, it throws `BiscuitError('RATE_LIMITED')` with
  `status: 400` and `details.rateLimit`.

Each other 400 stays `UPSTREAM`.

## What is not verified

`src/unverified.ts` holds each of these in one object, `UNVERIFIED`. Fix a wrong fact there.

- The OAuth URLs, the scope names, and the comma between scopes.
- The `lin_api_` and `lin_oauth_` token prefixes, and the rule that an API key has no `Bearer`.
- The names and the units of the rate-limit headers.
- The status 400 and the error code `RATELIMITED` of a spent rate limit.
- The `linear-delivery` header, and the action names `create`, `update` and `remove`.
- The workflow state types `triage` and `duplicate`.
- The text of the "not found" GraphQL error, which `fetch` reads as "the record is gone".
- The shape of an issue URL.

## Tests

`pnpm --filter @biscuit-ts/linear test`. No test uses the network. Each fixture is hand-made
from the types of the schema. With the schema file present, the fake service checks each
document and each fixture against it.
