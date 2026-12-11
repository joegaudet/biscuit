# @biscuit-ts/slack

The Slack connector of Biscuit.

- One action for each method of the Slack Web API: 313 actions for the 324 methods of the
  official Node SDK. The other 11 have a skip reason.
- A mirror of channels, messages, threads and users, with backfill and polling.
- The Events API over HTTP, with the signature check.
- OAuth v2 for a bot install and for one person, and pasted tokens.

```ts
import { createBiscuit } from '@biscuit-ts/core'
import { slack } from '@biscuit-ts/slack'

const biscuit = createBiscuit({ connectors: [slack], store, secrets, policy, stateSecret })

await biscuit.run(
  'slack.chat.postMessage',
  { channel: 'C0123456789', text: 'Shipped.' },
  { tenant: 'org-1', userId: 'u-7' },
)
```

This package was built with no Slack app and no access to Slack. See
[What is not verified](#what-is-not-verified).

## The exports

| Export                 | Use                                                                         |
| ---------------------- | --------------------------------------------------------------------------- |
| `slack`                | The connector. It has each action but the admin API.                        |
| `slackAdmin`           | The same connector with the admin API (`slack.admin.*`). The id is `slack`. |
| `createSlack(options)` | Makes a connector: `admin`, `botScopes`, `userScopes`, `now`.               |
| `OVERRIDES`            | The reviewed actions: title, description, risk, pagination.                 |
| `slackCall`            | Calls one method from server code and checks the `ok` flag.                 |
| `checkSlackResponse`   | Turns `{ ok: false, error }` into a `BiscuitError`.                         |
| `slackClassify`        | The `classify` function: names a reauth code and a rate-limit code.         |
| `messageRecord`, …     | The mapping functions. See [The mirror](#the-mirror).                       |
| `slackSignature`       | The signature of a request, for tests of a host app.                        |
| `EVENT_SUBSCRIPTIONS`  | The event types that the Slack app must subscribe to.                       |
| `ActionMap`            | The input and output type of each generated action.                         |

Give `createBiscuit` one of `slack` and `slackAdmin`, not both.

### Why the admin API is apart

The admin API has 106 actions. Each one needs an Enterprise Grid organization and the user
token of an org admin or owner. Most workspaces cannot call them. Each admin write changes
a workspace or an organization for each member. So the default connector leaves them out.
A model then sees 208 tools and not 314. `slack.skipped` lists each admin method with the reason.

`slackAdmin` marks each admin action with `identities: ['user']`.

## What the host app must set up

Make a Slack app at <https://api.slack.com/apps>. Then give Biscuit these secrets:

| Secret          | Where it comes from                                  |
| --------------- | ---------------------------------------------------- |
| `clientId`      | Basic Information → App Credentials → Client ID      |
| `clientSecret`  | Basic Information → App Credentials → Client Secret  |
| `signingSecret` | Basic Information → App Credentials → Signing Secret |

**Redirect URL.** Add the callback URL of the host app in OAuth & Permissions. It is the
`redirectUri` that the host app passes to `connections.start` and `connections.complete`.

**Bot scopes** (the default of the install flow, `DEFAULT_BOT_SCOPES`): `channels:read`,
`channels:history`, `groups:read`, `groups:history`, `im:read`, `im:history`, `mpim:read`,
`mpim:history`, `users:read`, `users:read.email`, `team:read`, `chat:write`, `reactions:read`,
`reactions:write`, `pins:read`, `pins:write`, `files:read`.

**User scopes** (the default of the personal grant, `DEFAULT_USER_SCOPES`): the read scopes
above, `chat:write`, `reactions:read`, `reactions:write` and `search:read`.

Add each scope that the app asks for to the Slack app first. Pass other lists with
`createSlack({ botScopes, userScopes })`. An action that needs another scope fails with
`UPSTREAM`, and `details.needed` names the scope.

**Events.** Turn on Event Subscriptions. Set the Request URL to the webhook route of the host
app (the route that calls `biscuit.webhook('slack', request)`). Slack sends a challenge: the
connector answers it. Subscribe to these bot events (`EVENT_SUBSCRIPTIONS`):

`message.channels`, `message.groups`, `message.im`, `message.mpim`, `reaction_added`,
`reaction_removed`, `channel_created`, `channel_rename`, `channel_archive`, `channel_unarchive`,
`member_joined_channel`, `user_change`, `team_join`.

**Membership.** A bot reads the history of a channel only when it is a member. Invite the bot
to each channel that the mirror must hold.

Socket Mode is out of scope. The connector takes events over HTTP only.

## Auth

`slack.auth` has four specs, in this order:

| Index | Type     | Kind      | Token   | Notes                                                   |
| ----- | -------- | --------- | ------- | ------------------------------------------------------- |
| 0     | `oauth2` | `install` | `xoxb-` | The bot install. Scopes go in `scope`.                  |
| 1     | `oauth2` | `user`    | `xoxp-` | One person. Scopes go in `user_scope`.                  |
| 2     | `token`  | `install` | `xoxb-` | A pasted bot token. `auth.test` checks it.              |
| 3     | `token`  | `user`    | `xoxp-` | A pasted user token. Search and the admin API need one. |

```ts
const { url, state } = await biscuit.connections.start('slack', {
  caller,
  redirectUri,
  kind: 'install', // or 'user'
})
// … the callback:
const connection = await biscuit.connections.complete('slack', query, { redirectUri })
```

- The account of a connection is the team id. For an org-wide install it is the enterprise id.
- `connection.meta` holds `teamId`, `enterpriseId`, `appId`, `botUserId` or `userId`, and
  `workspaceUrl`. The connector reads `workspaceUrl` with `auth.test`. Permalinks need it.
- The token of a person is under `authed_user` in the Slack answer. The `credentials` hook of
  the user spec reads it from there.
- **Token rotation.** When the Slack app has rotation on, the answer holds a refresh token and
  an expiry. The connector stores both and refreshes at `oauth.v2.access` before the token
  expires. A refused refresh sets the connection to `needs-reauth`.

## Actions

Each action is `slack.<method>`: `slack.chat.postMessage`, `slack.conversations.history`.

- The request is `POST https://slack.com/api/<method>` with a form body and a bearer token.
- A list or an object in the input (`blocks`, `attachments`, a list of ids) goes as JSON text.
  The official SDK does the same.
- The input has no `token` key. The token is the credential of the connection.
- `slack.files.uploadV2` is hand-written. It makes the three calls of the external upload
  flow. Pass the file as `content` (text) or `content_base64`.

### Errors

Slack answers HTTP 200 for a failed call, with `{ ok: false, error }`. Each action checks it:

| Slack error                                                          | `BiscuitError` |
| -------------------------------------------------------------------- | -------------- |
| `invalid_auth`, `token_revoked`, `token_expired`, `account_inactive` | `NEEDS_REAUTH` |
| `ratelimited`                                                        | `RATE_LIMITED` |
| Each other code                                                      | `UPSTREAM`     |

The connector has a `classify` function, `slackClassify`. The HTTP client of core calls it
for each answer. It names the first two rows of the table:

- For a reauth code, the client refreshes the token one time and sends the call again. This
  is how `token_expired` gets a new token. If the call fails again, the client throws
  `NEEDS_REAUTH` and the runtime sets the connection to `needs-reauth`.
- For `ratelimited`, the client waits `Retry-After` and sends the call again. When the limit
  stays, it throws `RATE_LIMITED` with `details.rateLimit.resetAt`.

These two errors come from core, so they do not have `details.error`. `checkSlackResponse`
handles each other code. There, `error.details.error` is the Slack code. `details.needed` and
`details.provided` are there for `missing_scope`.
An HTTP 429 is handled by the HTTP client of core: it waits `Retry-After` and tries again.

### Risk

| Risk          | `slack` | `slackAdmin` | Examples                                                              |
| ------------- | ------- | ------------ | --------------------------------------------------------------------- |
| `read`        | 72      | 108          | `conversations.history`, `users.list`, `search.messages`              |
| `write`       | 40      | 41           | `conversations.open`, `conversations.mark`, `reminders.add`           |
| `public`      | 72      | 118          | `chat.postMessage`, `reactions.add`, `conversations.invite`           |
| `destructive` | 24      | 47           | `chat.delete`, `conversations.archive`, `files.delete`, admin removes |
| Total         | 208     | 314          |                                                                       |

The rules:

- `public`: a message, a reaction, a pin, a channel change, a shared file, a profile, a user
  group, a modal. Other people see it.
- An ephemeral message (`chat.postEphemeral`) is `public`. One person sees it, and that person
  is not the caller.
- `conversations.open` (a direct message channel) is `write`. Nobody sees it until a message
  is sent. The message itself is `public`, also in a direct message.
- `destructive`: deletes, archives, uninstalls, revoked tokens and admin removals.
- Each admin write is `public` at least.

[`data/methods.json`](data/methods.json) is the audit table. It has one row for each of the 324
methods: read or write, the risk, the rule or the review that gave it, the scopes and where
they come from. To change a row, edit [`scripts/lib/classify.ts`](scripts/lib/classify.ts).

### Reviewed actions

[`src/overrides.ts`](src/overrides.ts) holds 39 actions that a person checked: the title, a
description for a model, the risk and the pagination. They have `generated: false`. Each
other action has the text of the SDK and `generated: true`.

### Skipped methods

11 methods have no action. `slack.skipped` gives the reason of each one.

- OAuth and token exchange (8): `oauth.access`, `oauth.v2.access`, `oauth.v2.exchange`,
  `oauth.v2.user.access`, `oauth.v2.beginShortTokenRotation`,
  `oauth.v2.completeShortTokenRotation`, `openid.connect.token`, `tooling.tokens.rotate`. They
  take a client secret or a refresh token.
- Websockets (2): `rtm.connect`, `apps.connections.open`.
- Binary upload (1): `users.setPhoto`.

Three more actions drop a binary key and keep the rest: `apps.icon.set` (`file`),
`files.remote.add` and `files.remote.update` (`preview_image`, `indexable_file_contents`).

## The mirror

| Native type | Shared type | Record id        | `scope`     |
| ----------- | ----------- | ---------------- | ----------- |
| `channel`   | none        | The channel id   | The channel |
| `message`   | `message`   | `<channel>:<ts>` | The channel |
| `thread`    | `thread`    | `<channel>:<ts>` | The channel |
| `user`      | `person`    | The user id      | The team id |

- A channel is a public channel, a private channel, a direct message or a group message.
- `scope` is the channel id. So the `filterQuery` of the host app can hide a private channel:
  return only the channel ids that the caller can see.
- A reply points at its thread: `shared.thread` is the thread of its `thread_ts`.
- A thread root gives two records: the message and the thread.
- Reactions are data on the message: `data.reactions`.
- The email of a person is there only when the token has `users:read.email`.
- `url` is the permalink: `https://<workspace>.slack.com/archives/<channel>/p<ts>`. A reply adds
  `?thread_ts=<root>&cid=<channel>`. A record has no `url` when `meta.workspaceUrl` is missing.

```ts
import { messageRecord, threadRecord, userRecord, channelRecord } from '@biscuit-ts/slack'

messageRecord(message, 'C0123456789', { workspaceUrl: 'https://acme.slack.com/' })
```

### Sync

| Resource   | Calls                                                                  | Poll   |
| ---------- | ---------------------------------------------------------------------- | ------ |
| `channels` | `conversations.list`                                                   | 1 hour |
| `users`    | `users.list`                                                           | 1 hour |
| `messages` | `conversations.list`, `conversations.history`, `conversations.replies` | 5 min  |

Settings (`createBiscuit({ settings: { slack: { … } } })`):

| Setting        | Default                                  | Meaning                                    |
| -------------- | ---------------------------------------- | ------------------------------------------ |
| `backfillDays` | `90`                                     | How far back the first pass reads history. |
| `channelTypes` | `public_channel,private_channel,mpim,im` | The `types` of `conversations.list`.       |

- **The backfill is bounded.** The first pass reads the last `backfillDays` days and no more.
  A thread whose root is in that range is read whole.
- **Resume.** One `pull` makes one Slack call. The cursor holds the place: the channel, the
  history page, the thread. A pass can stop at each step and go on later.
- **Rate limits.** Slack limits each method by tier. The HTTP client waits `Retry-After` on a 429. When the limit stays, `pull` throws `RATE_LIMITED` and the cursor does not move.
- **The poll** reads the messages since the start of the last pass, minus one minute.
- `channels` and `users` have no "changed since" filter in Slack. A poll reads the whole list.
- A channel that the bot cannot read is skipped.

**What the poll does not see.** Slack has no "changed since" filter for history. The poll does
not find an edit, a delete, a reaction or a new reply on a message older than the last pass.
The Events API gives those changes. Run the mirror with events on.

## Webhooks

- **Signature.** `X-Slack-Signature` is `v0=` and the hex HMAC-SHA256 of
  `v0:<timestamp>:<raw body>`, keyed with `signingSecret`. The compare takes constant time.
- **Timestamp.** `X-Slack-Request-Timestamp` must be within five minutes of now.
- **Challenge.** `verify` answers a `url_verification` request with the challenge, after the
  signature check.
- **Delivery id.** `event_id`. A resend of Slack has the same id, so it is applied one time.
- **Account.** `team_id`. For an org-wide install, `enterprise_id`.

| Event                                  | Change                                                           |
| -------------------------------------- | ---------------------------------------------------------------- |
| `message`                              | Upsert the message. A thread root also gives the thread.         |
| `message` in a thread                  | Upsert the reply. Read the root message and the thread again.    |
| `message_changed`                      | Upsert the new state of the message.                             |
| `message_deleted`                      | Delete the message and its thread record.                        |
| `reaction_added`, `reaction_removed`   | Change `data.reactions` of the stored message, or read it again. |
| `channel_created`                      | Upsert the channel.                                              |
| `channel_rename`, `channel_archive`, … | Change the stored channel, or read it again.                     |
| `member_joined_channel`                | Read the channel again. Membership is not a record.              |
| `user_change`, `team_join`             | Upsert the user.                                                 |

Each other event type gives no change. Interactivity payloads and slash commands are not read.

## References

`slack.references` finds Slack records in the text of any record:

- A message permalink, with or with no `?thread_ts=`: the message.
- `https://<workspace>.slack.com/archives/<channel>`: the channel.
- `https://app.slack.com/client/<team>/<channel>`: the channel.
- `<#C…|name>` and `<@U…>` in Slack text: the channel and the user.

## How the actions are made

Slack publishes no current OpenAPI file. The last one is from 2020 and has 174 methods.
So the schema comes from the TypeScript types of the official Node SDK, `@slack/web-api` 8.7.0.

```sh
pnpm --filter @biscuit-ts/slack run extract   # SDK types → OpenAPI file and the audit table
pnpm --filter @biscuit-ts/slack run codegen   # OpenAPI file → src/.generated
```

1. [`scripts/extract.ts`](scripts/extract.ts) reads `methods.ts` and the request and response
   types with the TypeScript type checker. It writes
   `schema/.generated/web-api.openapi.json` and `data/methods.json`. It needs the SDK source
   in `$BISCUIT_SCHEMAS/slack` (default `/home/user/biscuit-schemas/slack`).
2. `biscuit-codegen` reads that OpenAPI file with
   [`scripts/biscuit.codegen.ts`](scripts/biscuit.codegen.ts) and writes `src/.generated`.

Facts about the result:

- Each of the 324 methods has an input schema from the SDK types. No method uses a permissive
  schema. Each method also has an output schema.
- **The input is one flat object.** The SDK types are unions: "pass `text`, or `blocks`, or
  `attachments`". The script merges the shapes. A key is required only when each shape
  requires it. So the schema does not state the rules between keys. Slack checks them.
- Scopes come from the 2020 file for 149 methods. For 50 newer admin methods the scope follows
  the naming pattern (`admin.<family>:read` or `:write`), and the table marks it `rule`. The
  other 125 methods have no scope data.
- Read or write: the 2020 file marks 8 writes as GET (`views.open`, `apps.uninstall`, …).
  The review in `classify.ts` corrects them.
- A test runs both scripts in check mode. The extract check needs the SDK source and is
  skipped with a `SKIPPED` line when it is missing.

The generated files are in `src/.generated`, not `src/generated`. The lint and format config
of the repo ignores `.generated` folders.

`scripts/fixtures.ts` builds the webhook fixtures from the event samples of the Java SDK.

## What is not verified

No request went to Slack. [`src/endpoints.ts`](src/endpoints.ts) holds each of these facts in
one place:

- The OAuth v2 URLs, the `user_scope` parameter, and the shape of the token answer for a
  person (`authed_user`). The shape of a refresh answer for a user token.
- That Slack accepts scopes with spaces between them in `scope`. Core joins them with a space.
- The signature scheme and the five-minute window. They agree with the test kit of Biscuit,
  which was written apart from this package. Neither was checked against Slack.
- The list of error codes that mean a lost grant.
- The form encoding of nested values. It follows `WebClient.ts` of the Node SDK from memory:
  that file is not in the schema folder.
- The permalink format, and that `auth.test` returns the workspace URL in `url`.
- The upload flow of `slack.files.uploadV2`: that the upload URL takes the raw bytes with no
  token.
- That each method accepts POST with a form body. Reads are GET in the 2020 file.
- The default scope lists, and which methods need a user token (`admin.*`, `search.*`).
- The risk of methods that are new in the SDK (`agents.*`, `slackbot.*`, `entity.*`,
  `slackLists.*`, `todos.*`). Their names gave the risk.
- The values in the test fixtures. The event shapes are vendor samples. The API answers are
  hand-made from the SDK response types.
