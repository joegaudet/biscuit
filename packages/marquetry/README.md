# @biscuit-ts/marquetry

Biscuit in [Marquetry](https://ember-workbench.dev/marquetry/): generated UI for agents. A v2
addon in strict TypeScript and `.gts`.

- **A catalog and a registry.** Ten entries that a model can put in generated UI: a card for
  each shared type, a record list, linked records, the sync status and the approval card.
- **Tool components.** Components for `<Chat @toolComponents>` that show the result of a
  Biscuit tool call.
- **A prompt fragment.** It tells a model when to use each entry. It is made from the catalog.

The components reuse `@biscuit-ts/ember`. This package has no markup of a record, of the
approval card or of the sync status panel.

```bash
npm install @biscuit-ts/marquetry @biscuit-ts/ember @ember-marquetry/core @ember-marquetry/ember zod
```

Ember 6.12 or later. Marquetry 2.0.1 or later. Configure the `biscuit` service of
`@biscuit-ts/ember` first.

## Contents

- [Start](#start)
- [The catalog entries](#the-catalog-entries)
- [The approval entry](#the-approval-entry)
- [Text and addresses](#text-and-addresses)
- [Tool components](#tool-components)
- [The prompt fragment](#the-prompt-fragment)
- [Peer dependencies](#peer-dependencies)
- [Tests](#tests)
- [Limits of this version](#limits-of-this-version)

## Start

Merge the catalog and the registry with those of your app.

```gts
import { mergeCatalogs } from '@ember-marquetry/core'
import { Render, mergeRegistries } from '@ember-marquetry/ember'
import { biscuitCatalog, biscuitRegistry, biscuitPromptFor } from '@biscuit-ts/marquetry'
import { appCatalog, appRegistry } from './catalog'

export const catalog = mergeCatalogs(appCatalog, biscuitCatalog)
export const registry = mergeRegistries(appRegistry, biscuitRegistry)
export const system = catalog.prompt() + biscuitPromptFor(catalog)

<template>
  <Render @spec={{@spec}} @catalog={{catalog}} @registry={{registry}} />
</template>
```

`biscuitDefinitions()` and `biscuitComponents` give the same entries as plain objects. Use them
to pick entries for a catalog of your own.

## The catalog entries

Each entry has a description for the model. Each props schema is a `z.strictObject`: a prop
that is not listed is refused. Each prop has a `.describe()` text.

| Entry                     | Props                                             | Data comes from |
| ------------------------- | ------------------------------------------------- | --------------- |
| `BiscuitRecordCard`       | `connector`, `type`, `id`                         | The mirror      |
| `BiscuitPersonCard`       | The fields of `Person`, `connector`, `url`        | The props       |
| `BiscuitMessageCard`      | The fields of `Message`, `connector`, `url`       | The props       |
| `BiscuitThreadCard`       | The fields of `Thread`, `connector`, `url`        | The props       |
| `BiscuitWorkItemCard`     | The fields of `WorkItem`, `connector`, `url`      | The props       |
| `BiscuitRepoCard`         | The fields of `Repo`, `connector`, `url`          | The props       |
| `BiscuitEventCard`        | The fields of `CalendarEvent`, `connector`, `url` | The props       |
| `BiscuitRecordList`       | `title?`, `records` (at most 50)                  | Both, see below |
| `BiscuitLinkedRecords`    | `connector`, `type`, `id`, `title?`               | The mirror      |
| `BiscuitConnectionStatus` | `connectionId`                                    | The API         |
| `BiscuitApproval`         | `approvalId`                                      | The API         |

- **The cards of a shared type** take the `shared` object of a `biscuit_query` record as it
  is. The `type` key is optional. `connector` and `url` are the keys of the record.
- **`BiscuitRecordCard` is the safer choice.** The model passes only a reference. The app
  loads the record with the `record` resource, so the policy of the host app applies and the
  content is the real record. It has a loading, a missing and an error state.
- **`BiscuitRecordList`** takes references and inline records in one list. An inline record
  is `{ shared, connector?, url? }`. A reference is `{ connector, type, id }`.
- **`BiscuitLinkedRecords`** reads the links of a record with the `links` resource. It shows
  the other end of each link, in groups by connector. Each linked record loads by reference.
- **`BiscuitConnectionStatus`** finds the connection in the shared connection list. It then
  shows `<BiscuitSyncStatus>`.

No entry takes children or slots. No entry has an event. The catalog has no action, so this
package exports no `biscuitActions`.

`<Render>` repairs a spec with one prop that is not listed: it removes the prop. With more
than one, it shows its fallback. This is the behaviour of Marquetry 2.0.1.

## The approval entry

`BiscuitApproval` shows `<BiscuitApprovalCard>` for one approval id. It is how a person
decides a write that the policy of the host app sent to a person (FR-4).

- **Only a person approves.** A click on **Approve and run** calls `biscuit.approve(id)`.
  The request goes through the `biscuit` service, so the session of the host app
  authenticates it.
- **The model can only place the card.** The one prop is `approvalId`. The entry has no
  event, and the component never calls `@emit`. No catalog action approves, rejects or clicks.
- **The model cannot change what the card says.** The card reads the approval with
  `GET /approvals/:id`. The action, the input, the risk and the connection are those of the
  server. A prop such as `action`, `risk` or `input` is refused by the schema.
- **An id that the server does not know** shows "No such approval" and no button.

Do not add a catalog action that calls `biscuit.approve`. Do not give the approve route to an
agent. See the server README.

## Text and addresses

- Each text of a record, of a tool result or of a prop is bound as text. No template has
  triple curlies or `htmlSafe`.
- Each link goes through `safeUrl` of `@biscuit-ts/ember`. Only `http:` and `https:` open.
  A `javascript:` or `data:` address makes plain text.
- A card of inline props loads no image. The `avatarUrl` prop is accepted and not shown. An
  image address of a model could carry data to another host. `BiscuitRecordCard` shows the
  avatar of the mirrored record.

## Tool components

`<Chat @toolComponents>` of `@ember-marquetry/chat` takes a fixed map: tool name → component.

```gts
import { Chat } from '@ember-marquetry/chat'
import { biscuitToolComponents, biscuitToolComponentsFor } from '@biscuit-ts/marquetry'

// The tools with a fixed name:
<Chat @toolComponents={{biscuitToolComponents}} … />

// With tools of one action (`createTools(biscuit, { actions: ['github.issues.*'] })`):
const toolComponents = biscuitToolComponentsFor(tools) // tools, or a list of tool names
```

| Tool                                       | Component            | Shows                        |
| ------------------------------------------ | -------------------- | ---------------------------- |
| `biscuit_query`, `biscuit_search`          | `BiscuitRecordsTool` | A list of records or of hits |
| `biscuit_get_record`                       | `BiscuitRecordTool`  | One record                   |
| `biscuit_links`                            | `BiscuitLinksTool`   | Linked records, by connector |
| `biscuit_run_action`, a tool of one action | `BiscuitActionTool`  | The three shapes below       |

`<Chat>` reads the map with `Object.hasOwn`, so a function cannot stand in for the map.
`biscuitToolComponentsFor(tools, { only? })` builds the map from the tools of the agent.
`biscuitToolComponentFor(name)` gives the component of one name.

A result of an action has three shapes:

- **Done.** A short summary with the action name. The output is in a closed `<details>`, as
  plain text fields.
- **Pending approval.** The live approval card, loaded from the server by `approvalId`. The
  `action`, `risk` and `reason` texts of the tool result are not shown.
- **Refused or failed.** The code (`REFUSED`, `NO_POLICY`, `NEEDS_REAUTH`, …), a sentence
  for a person and the message, with the `alert` role.

Each component also handles these cases:

- **The form of the output.** The `ToolResult` of `execute`, its `structured` object, its
  JSON `text`, or the result of the MCP server. `readToolResult(output)` reads each one.
- **The `untrusted()` wrapper.** The content is in `data`. It is shown as text.
- **A truncated result.** A cut list shows its items and a notice. A result that was cut as
  text shows the start as plain text.
- **The states of a call.** Running, error text of the transport, and the gate of the chat.

**The gate of the chat is not a Biscuit approval.** A part with the status
`approval-requested` shows **Allow the call** and **Do not allow**. A click calls `@onApprove`
or `@onDeny` of the chat. This lets the agent make the call. The policy of the host app still
decides each write, and a pending write still needs the approval card.

## The prompt fragment

```ts
biscuitPrompt // the fragment for biscuitCatalog
biscuitPromptFor(catalog, { heading? }) // the fragment for a merged or a picked catalog
biscuitPromptRules // the rules alone, for catalog.prompt({ rules })
```

The fragment lists each catalog component whose name starts with `Biscuit`, with the
description of the catalog. It then names the entry for each tool, and the rules. It copies no
description, so it cannot drift from the catalog.

## Peer dependencies

| Package                  | Range       | Note                                  |
| ------------------------ | ----------- | ------------------------------------- |
| `@biscuit-ts/ember`      | this repo   | The service, the resources, the views |
| `@ember-marquetry/core`  | `^2.0.1`    | `defineCatalog`, the thread types     |
| `@ember-marquetry/ember` | `^2.0.1`    | `defineRegistry`, `<Render>`          |
| `@ember-marquetry/chat`  | `^2.0.1`    | Optional. Only for `@toolComponents`  |
| `ember-source`           | `>= 6.12.0` |                                       |
| `zod`                    | `^4.1.0`    | The props schemas                     |

This package imports nothing of `@ember-marquetry/chat` at run time. Its public types do not
import it either. `@ember-marquetry/chat` 2.0.1 needs `@ember-joinery/ember` and
`@ember-joinery/code-block` `^1.0.1`. An app that does not use the chat needs none of them.
This package does not depend on `@ember-marquetry/joinery`.

## Tests

The tests are in `test-app/` of the repo: QUnit in headless Chrome.

```bash
pnpm --filter @biscuit-ts/ember build
pnpm --filter @biscuit-ts/marquetry build
CI=1 pnpm --filter test-app test
```

- The harnesses are in `test-app/tests/harnesses/marquetry.ts`.
- Each catalog entry renders through the real `<Render>` of Marquetry from a spec object.
- Each tool part comes from the real `reduceThread` of `@ember-marquetry/core`.
- The HTTP API is mocked with `@harnessed-ts/ember/mock` and the OpenAPI document of the server.
- An axe audit runs on each component, in each main state.

## Limits of this version

- No test renders the real `<Chat>`. A type check in `src/-private/chat-contract.ts` proves
  that the map fits `@toolComponents` of `@ember-marquetry/chat` 2.0.1.
- `biscuit_find_actions` and `biscuit_list_connections` have no tool component. The chat
  shows them with its default.
- A decision in the approval card does not write to the thread of the chat. The agent learns
  the outcome when the host app tells it.
- `BiscuitConnectionStatus` polls every 5 seconds, as `<BiscuitSyncStatus>` does by default.
- A list shows at most 50 records, and linked records at most 50. Each reference is one request.
- The texts are English. There is no translation hook yet.
