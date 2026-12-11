# @biscuit-ts/notion

The Notion connector of Biscuit.

- 89 actions: one for each operation of the official Notion SDK, plus 10 fixed-body actions.
- OAuth of a public integration, and a pasted internal integration token.
- A mirror of pages, databases, data sources, comments and users.
- Webhooks with a signature check, and page URLs as references.

```ts
import { createBiscuit } from '@biscuit-ts/core'
import { notion } from '@biscuit-ts/notion'

const biscuit = createBiscuit({
  connectors: [notion],
  store,
  secrets,
  policy,
  settings: { notion: { backfillDays: 90 } },
})

await biscuit.run('notion.pages.getMarkdown', { page_id }, caller)
```

Node 22.12 or later. ESM only.

**No part of this package ran against the live Notion API.** See [Not verified](#not-verified).

## Where the actions come from

Notion publishes no complete OpenAPI file. The source is the TypeScript of the official SDK,
`@notionhq/client` 5.35.0 (`api-endpoints/*.ts`). It has 83 endpoint definitions.

1. `pnpm --filter @biscuit-ts/notion run extract` runs `scripts/extract.ts`. It reads each
   endpoint const: the method, the path, and the path, query and body keys. It reads the schema
   of each key from the request type, with the TypeScript type checker
   (`ts-json-schema-generator`). It writes `schema/.generated/notion-sdk.openapi.json` (OpenAPI 3.1) and
   `schema/.generated/extraction-report.json`.
2. `pnpm --filter @biscuit-ts/notion run codegen` runs `@biscuit-ts/codegen` over that file.
   It writes `src/.generated/`. `biscuit.codegen.json` is the config.
3. `src/overrides.ts` sets the risks and the reviewed text.

The extract step needs the SDK files in `$BISCUIT_SCHEMAS/notion/notion-sdk-js`. The codegen
step needs only the committed schema file. A test runs the `--check` mode of both.

Facts of the extraction (`schema/.generated/extraction-report.json`):

| Fact                                            | Count |
| ----------------------------------------------- | ----- |
| SDK endpoint definitions                        | 83    |
| Distinct operations (method and path)           | 82    |
| Inputs with a schema from the SDK types         | 82    |
| Inputs with a permissive schema (no conversion) | 0     |
| Outputs with a schema from the SDK types        | 82    |
| Shared schemas (`$defs`)                        | 152   |

Limits of the extracted schemas:

- **Union bodies are flattened.** Eight request types are a union of objects. An action input
  is one flat object. Each key takes the union of its schemas. An `anyOf` of `required` lists
  keeps the keys that each variant needs. The flat schema accepts a mix of keys of two variants.
  The endpoints: `updateSession`, `continueThread`, `updateBlock`, `createComment`,
  `updateComment`, `createMeetingNote`, `oauthToken`, `updatePageMarkdown`.
- **The views endpoints.** The SDK lists no body keys for `createView`, `updateView` and
  `createViewQuery`. `Client.ts` sends each other argument as the body. The schema does the same.
- **`updateDatabase.archived`** is in the SDK type and in no key list. The SDK does not send
  it. The schema leaves it out.
- **`updateSessionStream`** is the event-stream form of `POST /sessions`. It is not a separate
  operation. `notion.agents.updateSession` covers the operation with no stream.
- The generated TypeScript types (`ActionMap`) come from the same schemas.

## Actions

Names are `notion.<SDK module>.<verb>`, for example `notion.pages.create`,
`notion.blocks.listChildren`, `notion.dataSources.query`, `notion.search.search`.

| Risk          | Count | Rule                                                               |
| ------------- | ----- | ------------------------------------------------------------------ |
| `read`        | 38    | Each GET. `POST /search`. Each `POST …/query`.                     |
| `write`       | 37    | Each other POST and PATCH.                                         |
| `destructive` | 12    | Each DELETE. `agents.batch`. The trash, archive and erase actions. |
| `public`      | 2     | `comments.create` and `comments.update`.                           |

- **Comments are `public`.** Each person with access to the page sees a comment.
- **Pages, blocks and databases are `write`.** Who sees them depends on the sharing of the
  parent. The API does not say who that is.
- **Trash, archive and erase have their own actions.** The update actions do not take
  `in_trash`, `archived`, `is_archived` or `erase_content`. Use `notion.pages.trash`,
  `.restore`, `.archive`, `.unarchive`, `.eraseContent`, `notion.blocks.restore`,
  `notion.databases.trash`, `.restore`, `notion.dataSources.trash` and `.restore`. So a policy
  can allow an update and still ask a person before a page goes to the trash.
- **File uploads.** `notion.fileUploads.send` and `notion.agentSkills.uploadSkill` are written
  by hand. They take `file: { data, encoding?: 'utf8' | 'base64', filename?, content_type? }` and
  send multipart form data.
- **Skipped.** `POST /oauth/token`, `/oauth/revoke` and `/oauth/introspect` have no action. They
  need the client id and secret, not the token of a connection.
- **Groups that may not be open to you.** The 43 actions of `agents`, `agentSkills`, `views` and
  `meetingNotes` exist, and their descriptions say that availability is not verified. They are
  not skipped: an action that Notion refuses fails with a clear `UPSTREAM` error, and the policy
  still decides each write.
- 42 actions have `generated: false`: the actions with reviewed text (`reviewed` in
  `src/overrides.ts`), the 10 fixed-body actions and the 2 upload actions.

`Notion-Version` is never an input. The connector sends `2025-09-03`, the default of the SDK.
The setting `notionVersion` replaces it.

## Auth

`notion.auth` has three specs:

| Index | Type     | Kind      | Use                                                 |
| ----- | -------- | --------- | --------------------------------------------------- |
| 0     | `oauth2` | `install` | An admin connects a workspace for the organization. |
| 1     | `oauth2` | `user`    | One person connects the pages that they picked.     |
| 2     | `token`  | `install` | A pasted token of an internal integration.          |

Notion gives one bot token for each authorization. The bot acts as the integration, never as
the person. So Notion has no real "act as this user" grant. Both OAuth specs use the same flow.
The `user` kind lets one person connect their own set of pages for their agent.

The account is the workspace id. `meta` has `workspaceId`, `botId`, `ownerType` and
`ownerUserId`. Notion has no OAuth scopes, so `scopes` is empty.

The host app must register in Notion:

- A **public integration**, for OAuth. Secrets: `clientId`, `clientSecret`.
- The **redirect URI** of your callback route.
- The **capabilities**: read content, update content, insert content, read comments, insert
  comments, and read user information (with email addresses, for the person link rule).
- A **webhook subscription** to your webhook route, with the page, database, data source and
  comment events. Secret: `webhookVerificationToken`.

For an internal integration, paste its token with `connections.createWithToken`. A person must
share each page or database with the integration in Notion.

## The mirror

| Native type   | Shared type | Notes                                                                     |
| ------------- | ----------- | ------------------------------------------------------------------------- |
| `page`        | none        | `text` is the title, the simple properties and the block text.            |
| `task`        | `work-item` | A second record for a page that is a work item. Same id.                  |
| `database`    | none        |                                                                           |
| `data_source` | none        | `data.properties` is the schema, with the status groups.                  |
| `comment`     | `message`   | The thread is its discussion.                                             |
| `discussion`  | `thread`    | Made from the comments of one `discussion_id`. The container is the page. |
| `user`        | `person`    | The email is there only with the email capability.                        |

**Work items.** A page is a work item only when it has a `status` property with a value, and
the schema of its data source puts that option in one of the three status groups of Notion.
`To-do` gives `open`. `In progress` gives `in-progress`. `Complete` gives `done`. The page
alone has the option and not the group, so any other page maps to no shared type. A native type
maps to one shared type or to none. So the work item is a second record, of the type `task`.

**Scope.** The scope of a record is the id of its parent: the database of a row, the parent
page, or `workspace`. A comment has the scope of its page. Notion gives access for each
integration share, and the API has no list of the people who can see a page. So the scope
cannot give a per-user view. A host app that needs one must map scopes to people itself.

The mapping functions are pure and exported: `pageRecord`, `taskRecord`, `workItemOf`,
`dataSourceRecord`, `databaseRecord`, `commentRecord`, `discussionRecord`, `userRecord`,
`blockText`, `plainText`, `scopeOf`.

## Sync

| Resource       | Types                                   | How                                                  |
| -------------- | --------------------------------------- | ---------------------------------------------------- |
| `pages`        | `page`, `task`, `comment`, `discussion` | `POST /search` for pages, newest edit first.         |
| `data_sources` | `data_source`, `database`               | `POST /search` for data sources, then each database. |
| `users`        | `user`                                  | `GET /users`. Each poll reads the whole list.        |

- Search has no `since` filter. A poll reads the newest edits first. It stops at the first
  result that is older than the last edit time it saw. It reads the results of that same
  time again.
- For each changed page the sync reads its blocks for the text, and its comments.
- A cursor is JSON text. A backfill resumes from the stored cursor.

Settings (`settings.notion`):

| Setting            | Default      | Meaning                                                     |
| ------------------ | ------------ | ----------------------------------------------------------- |
| `notionVersion`    | `2025-09-03` | The `Notion-Version` header.                                |
| `backfillDays`     | 90           | The backfill reads what changed in the last N days. 0: all. |
| `syncPageSize`     | 20           | Results of one search request.                              |
| `maxBlockDepth`    | 2            | Levels of blocks to read for the text of a page.            |
| `maxBlockRequests` | 10           | The most block requests for one page.                       |
| `maxTextLength`    | 20000        | The longest `text` of a page.                               |
| `syncComments`     | `true`       | `false`: do not read comments.                              |

Limits:

- A page in the trash is not in the search results. The mirror learns of it from the webhook
  `page.deleted` only.
- A new comment does not change the edit time of its page. Between two edits of the page, the
  mirror learns of a comment from the webhook `comment.created` only.
- With no "read comments" capability, Notion answers 403. The pages still sync.
- A child page and a child database are not opened for the text of their parent.

## Webhooks

- The signature is `X-Notion-Signature: sha256=<hex HMAC-SHA256 of the raw body>`. The key is the
  verification token of the subscription: the secret `webhookVerificationToken`. The compare
  takes constant time. The scheme has no signed timestamp, so no request is too old.
- The delivery id is the `id` of the event. The account is its `workspace_id`.
- An event carries ids, not content. Page, database, data source and comment events give
  `refetch` changes. `SyncResource.fetch` reads the record. A `deleted` event gives `delete`.
- File upload and view events give no changes: the mirror has no such record.
- `WEBHOOK_EVENTS` lists the 32 event types and what each one does.

**The first request of a subscription.** Notion sends `{ "verification_token": "…" }` one time.
`verify` answers 200 and changes nothing. The connector cannot store the token. Read it in your
webhook route and store it as the secret:

```ts
import { verificationTokenOf } from '@biscuit-ts/notion'

const token = verificationTokenOf(rawBody)
if (token) await secretStore.write('biscuit/notion/webhookVerificationToken', token)
```

Do not log the token.

## References

`notion.references` finds page URLs on `notion.so` and `www.notion.so` in any text: with a
title (`…/Launch-plan-<32 hex>`), with the id alone, with or without dashes, and the `?p=<id>`
form of a page that is open in a database view. The ref has the dashed id and the type `page`.
A URL does not say if its id is a page or a database.

`pageIdOfUrl(url)` and `normalizeId(id)` are exported.

## Rate limits

Notion sends no rate-limit headers. `notion.rateLimit` reads `Retry-After` of a 429, in seconds
or as a date. The HTTP client of core waits and tries again.

## Not verified

No credentials and no Notion app were available. These points come from the SDK source or from
memory of the documentation, and no request to Notion checked them:

- Each request and response shape. The fixtures of the tests are hand-made from the SDK types.
- The authorize URL and `owner=user` (documentation). The token URL is in the SDK.
- The token exchange and the refresh. Both send a **JSON body**, as the SDK does
  (`tokenRequest: 'json'` in the auth specs), with the client id and secret in a Basic header.
  The core runtime sends no `Notion-Version` header to the token URL.
- The first webhook request and its `verification_token` body (documentation).
- The `?p=` URL form, and that no other host (`notion.site`, `app.notion.com`) needs a pattern.
- The rate of about 3 requests each second (documentation).
- Which actions need a beta flag, a plan or a personal access token.
- That `GET /comments?block_id=<page id>` returns each open comment of the page.
- That a 403 is the answer with no comment capability.
- The names of the status groups in a response (`To-do`, `In progress`, `Complete`). They are
  the values of `StatusOptionGroup` in the SDK request types.
