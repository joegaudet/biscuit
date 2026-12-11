# @biscuit-ts/ember

Biscuit in an Ember app. A v2 addon in strict TypeScript and `.gts`.

- **A service.** `biscuit` holds the API client and the shared lists.
- **Resources.** Plain typed objects that follow tracked state: records, links, connections,
  approvals and actions.
- **Components.** The connect flow, the sync status panel, the approval card and small views of
  the shared types.
- **Live updates.** A small adapter interface pushes mirror changes into the resources.

The addon talks to the web process only through `@biscuit-ts/server/client`. No token reaches
the browser.

```bash
npm install @biscuit-ts/ember
```

Ember 6.12 or later. Embroider and Vite, or a classic build.

## Contents

- [Start](#start)
- [The service](#the-service)
- [Resources](#resources)
- [Components](#components)
- [Styles](#styles)
- [Live updates](#live-updates)
- [Text is data](#text-is-data)
- [Tests](#tests)
- [Limits of this version](#limits-of-this-version)

## Start

Configure the service one time, for example in the application route.

```ts
import Route from '@ember/routing/route'
import { service } from '@ember/service'
import type { BiscuitService } from '@biscuit-ts/ember'

export default class ApplicationRoute extends Route {
  @service declare biscuit: BiscuitService

  beforeModel() {
    this.biscuit.configure({ baseUrl: '/biscuit', credentials: 'include' })
  }
}
```

Then use a component in a template.

```gts
import { BiscuitConnect, BiscuitApprovals } from '@biscuit-ts/ember'
import '@biscuit-ts/ember/styles/biscuit.css' // optional

<template>
  <BiscuitConnect />
  <BiscuitApprovals />
</template>
```

## The service

```ts
biscuit.configure({ baseUrl, fetch?, headers?, credentials?, live?, navigate? })
biscuit.configure({ client, live?, navigate? }) // a client of your own, for example a fake
```

| Member                                      | Use                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------- |
| `configure(options)`                        | Sets the client. Each resource then loads again.                      |
| `client`                                    | The `BiscuitClient`. It throws before `configure`.                    |
| `isConfigured`                              | `true` after `configure`. Tracked.                                    |
| `run(name, input?, options?)`               | Runs an action. See below.                                            |
| `approve(id)`, `reject(id, reason?)`        | Decides a pending write. The approval card calls these.               |
| `connectorList`, `connectionList`           | The shared, tracked lists. `value`, `isLoading`, `error`, `reload()`. |
| `seenApprovals`, `latestApproval(approval)` | The approvals that this tab got or decided. Tracked.                  |
| `actionMeta(name)`, `loadActionMeta(name)`  | The cached meta of an action. Tracked.                                |
| `navigate(url)`                             | Sends the browser to a URL. The connect flow uses it.                 |
| `live`                                      | The live adapter, when you set one.                                   |

### `run`

```ts
const result = await this.biscuit.run('github.issues.comment', input, { connectionId })
if (result.status === 'done') show(result.output)
else showCard(result.approval) // 'pending': the host policy asked for a person
```

A pending approval goes in `seenApprovals`. Each `approvals` resource with a matching filter
shows it at once.

## Resources

A resource takes an owner and a thunk. The owner is a component, a service or a route.

```gts
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { query, BiscuitRecord } from '@biscuit-ts/ember'

export default class Issues extends Component {
  @tracked text = ''
  issues = query(this, () => ({ connectors: ['github'], type: 'issue', search: this.text }))

  <template>
    {{#if this.issues.isLoading}}Loading…{{/if}}
    {{#each this.issues.records as |record|}}
      <BiscuitRecord @record={{record}} />
    {{/each}}
    {{#if this.issues.hasMore}}
      <button type="button" {{on "click" this.issues.loadMore}}>More</button>
    {{/if}}
  </template>
}
```

| Function                         | Gives                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `query(owner, () => Query)`      | `records`, `isLoading`, `isLoadingMore`, `error`, `hasMore`, `loadMore()`, `reload()` |
| `record(owner, () => ref)`       | `record`, `isMissing`, `isLoading`, `error`, `reload()`                               |
| `links(owner, () => ref)`        | `links`, `isLoading`, `error`, `reload()`                                             |
| `connections(owner)`             | `connections`, `isLoading`, `error`, `reload()`. One shared list.                     |
| `connectors(owner)`              | `connectors`, `isLoading`, `error`, `reload()`. One shared list.                      |
| `approvals(owner, () => filter)` | `approvals`, `isLoading`, `error`, `reload()`                                         |
| `actions(owner, () => filter)`   | `actions`, `total`, `hasMore`, `loadMore()`, `isLoading`, `error`, `reload()`         |

Rules of each resource:

- **Lazy.** Nothing loads before the first read.
- **Tracked.** The thunk reads tracked state. A change starts a new request on the next read.
- **No stale data.** A new request aborts the old one. An old answer never replaces a new one.
- **A changed input clears the value.** A `reload()` keeps the old value until the answer.
- **Lifetime.** The resource stops when the owner is destroyed.
- **Test waiters.** `await settled()` waits for each request.
- **A thunk that returns `undefined`** loads nothing.

Each resource also has `settled`: a promise of the request in flight.

The resources are plain tracked classes with destroyables. They do not need `ember-resources`.

## Components

Each component takes `...attributes` on its root element. Each has a loading, an empty and an
error state. Each status change goes to a live region.

### `<BiscuitConnect>`

The connect flow. It lists each connector with its auth kinds and its connections.

```gts
<BiscuitConnect @onConnected={{this.connected}} @connectors={{array "github" "slack"}} />
```

| Argument       | Use                                                                     |
| -------------- | ----------------------------------------------------------------------- |
| `@returnUrl`   | The URL after the OAuth callback. Default: the URL of the page.         |
| `@navigate`    | Sends the browser to the service. Default: `biscuit.navigate`.          |
| `@onConnected` | `(connectionId, connectorId)`: after an OAuth return or a pasted token. |
| `@onRemoved`   | `(connection)`: after a remove.                                         |
| `@connectors`  | Show only these connector ids.                                          |

Blocks: `<:title>`, `<:loading>`, `<:empty>`.

- **Connect** calls `POST /connections/:connector/start` and sends the browser to the answer.
  The component refuses an address that is not `http:` or `https:`.
- **A token connector** gets a form. The input has the type `password`. The token is not kept
  and it is cut out of each error text.
- **Each connection** shows the account, the kind (`Person`, or `Bot or install`) and the status.
- **Reconnect** shows when the lifecycle machine allows `reauthorize`: the status is
  `needs-reauth`.
- **Remove** asks first. The focus goes to **Cancel**. After a remove the focus goes to the notice.
- **The OAuth return.** Set `afterConnect` of the server to the page of this component. The
  component reads `?connector=…&connection=…` or `?connector=…&error=…`. An error code maps to
  a fixed sentence. Text of the URL is never shown.

Remove the query parameters in `@onConnected`, for example with a route transition.

### `<BiscuitSyncStatus @connection>`

The sync status panel. It reads `GET /connections/:id`.

```gts
<BiscuitSyncStatus @connection={{connection}} @pollMs={{10000}} />
```

| Argument      | Use                                                              |
| ------------- | ---------------------------------------------------------------- |
| `@connection` | The connection. The panel then follows the status of the server. |
| `@pollMs`     | Milliseconds between two reads. Default 5000. `0`: no polling.   |
| `@total`      | The record count that your app expects, when it knows one.       |

Blocks: `<:title>`, `<:empty>`.

- **The lifecycle.** The steps come from `ConnectionState` of `@biscuit-ts/worker/lifecycle`.
  The panel and the worker use one machine, so the labels cannot drift.
- **Each resource** shows the phase, the record count, the last run, the next run and the problem.
- **Problems.** The worker writes `failed 3 times: <message>` and `rate-limited until <time>`
  in `SyncState.error`. The panel shows a sentence for each, not the raw text.
- **Backfill progress.** The panel shows the counts of resources and records. It shows a
  percent only with `@total`. With no total it says "Progress is not known".
- **Polling** stops while the tab is hidden. It reads at once when the tab is back.

### `<BiscuitApprovalCard @approval>` and `<BiscuitApprovals>`

One write that waits for a person.

```gts
<BiscuitApprovals @state="pending" @onDecided={{this.decided}} />
<BiscuitApprovalCard @approval={{approval}} />
```

| Argument      | Use                                                    |
| ------------- | ------------------------------------------------------ |
| `@approval`   | The approval.                                          |
| `@action`     | The meta of the action. Default: `GET /actions/:name`. |
| `@connection` | The connection. Default: the shared connection list.   |
| `@onDecided`  | `(approval)`: after an approve or a reject.            |

Blocks of the card: `<:title as |approval|>`, `<:input as |fields|>`.
Blocks of the list: `<:title>`, `<:card as |approval|>`, `<:empty>`. `@state` is `pending` by
default. `all` shows each state.

The card shows:

- the title, the name and the description of the action;
- the risk, as text and with a mark. `destructive` and `public` also get a warning sentence and
  their own border. The risk never depends on colour alone;
- the connection that the action runs as: the account, `Person` or `Bot or install`;
- who asked: the agent and the user of the caller;
- the full input, as plain text. A long value is collapsed behind a native `<details>`;
- the sentence "Approve runs this action for real … It is not a preview."

**Approve and run** and **Reject** are disabled while a request is in flight. A second click
does nothing. Afterward the card shows the result, or the error of the action, or the error of
the API. Never give the approve route to an agent: see the server README.

### `<BiscuitRecord @record>`

Plain views of the shared types, for an app that does not use Marquetry.

```gts
<BiscuitRecord @record={{record}} />
<BiscuitWorkItem @item={{item}} @url={{url}} />
```

`<BiscuitRecord>` picks `<BiscuitPerson>`, `<BiscuitMessage>`, `<BiscuitThread>`,
`<BiscuitWorkItem>`, `<BiscuitRepo>` or `<BiscuitEvent>` from `record.shared.type`. A record with no shared type
gets a plain view, or your `<:other as |record|>` block.

`<BiscuitExternalLink @url>` makes a link with `target="_blank"` and
`rel="noopener noreferrer"`. It makes plain text for an address that is not `http:` or `https:`.

`<BiscuitFields @fields={{fieldsOf value}}>` is the plain-text field list of the approval card.

## Styles

The components need no design system. The stylesheet is optional:

```ts
import '@biscuit-ts/ember/styles/biscuit.css'
```

- Each class name starts with `biscuit-` and names a part: `biscuit-approval__title`.
- Each colour and size is a custom property on `.biscuit`. Set them to theme the components:

```css
.biscuit {
  --biscuit-accent: #7c3aed;
  --biscuit-radius: 12px;
  --biscuit-font: 'Inter', sans-serif;
}
```

- To use Joinery or your own components, do not import the stylesheet. Style the class names,
  or replace a part with a named block. The `data-biscuit-*` attributes hold the state:
  `data-biscuit-status`, `data-biscuit-risk`, `data-biscuit-state`.
- To replace a whole component, use the resources and the functions that it uses:
  `connections`, `approvals`, `lifecycleSteps`, `syncRow`, `backfillSummary`, `riskInfo`,
  `fieldsOf`, `connectReturn`, `safeUrl`.

## Live updates

The service takes an optional `live` adapter:

```ts
interface LiveAdapter {
  subscribe(
    room: string,
    onUpsert: (change: { ref: RecordRef; record?: StoredRecord }) => void,
    onRemove: (ref: RecordRef) => void,
  ): () => void // the function that stops it
  rooms?(target: { connectors?: readonly string[]; ref?: RecordRef }): readonly string[]
}

this.biscuit.configure({ baseUrl: '/biscuit', live })
```

A resource subscribes to the rooms of what it shows. The rooms come from the `rooms` option of
the resource, or from `live.rooms(target)`.

```ts
import { roomName } from '@biscuit-ts/dovetail/names'

issues = query(this, () => ({ connectors: ['github'], type: 'issue' }), {
  rooms: () => [roomName(this.session.tenant, 'github')],
})
```

| Notice                       | `query`                       | `record`                | `links`          |
| ---------------------------- | ----------------------------- | ----------------------- | ---------------- |
| Upsert with a record, shown  | Replaces the record in place. | Replaces the record.    | Loads again.     |
| Upsert of a record not shown | Loads the first page again.   | Nothing.                | Nothing.         |
| Upsert with no record        | Loads the first page again.   | Reads the record again. | Loads again.     |
| Remove                       | Takes the record out.         | `isMissing` is `true`.  | Drops its links. |

Many notices in one turn make one request. A notice with no record is the safe form: the
browser then reads the record through the API, and the query policy of the host app applies.

**This package ships no Dovetail adapter yet.** `@biscuit-ts/dovetail` has the server side and
the names. It has no browser side. The interface here has tests with a fake adapter.

## Text is data

Text of a service or of an agent is never markup here.

- No template uses triple curlies or `htmlSafe` for such text.
- A link opens only an `http:` or `https:` address.
- The OAuth return shows fixed sentences, never text of the URL.
- A test renders `<img src=x onerror=…>` in each such field and checks that it stays text.

## Tests

The tests are in `test-app/` of the repo: QUnit in headless Chrome.

```bash
pnpm --filter @biscuit-ts/ember build
CI=1 pnpm --filter test-app test
```

- One harness class for each component, in `test-app/tests/harnesses`.
- The HTTP API is mocked with `@harnessed-ts/ember/mock`. The mock checks each request and each
  answer against `@biscuit-ts/server/openapi.json`.
- An axe audit (axe-core) runs on each component, in each main state.

## Limits of this version

- No Dovetail adapter. See "Live updates".
- A client that you pass to `configure({ client })` takes no abort signal. Its stale answers
  are dropped, but its requests run to the end. With `baseUrl`, the request is aborted.
- A live upsert of a record that a query does not show loads the first page again. Pages from
  `loadMore()` are then gone.
- The panel counts only the sync resources that started. The API lists no resource before its
  first run.
- The texts of the components are English. There is no translation hook yet.
- The connect flow sends no `extra` values with a pasted token.
