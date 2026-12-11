# @biscuit-ts/millwork

Biscuit records as typed [WarpDrive](https://warp-drive.io) records, with
[Millwork](https://ember-workbench.dev/millwork/) codecs. The package is optional. Use it when
an Ember app keeps mirrored data in its WarpDrive store.

- A JSON:API mapping of a `StoredRecord`.
- WarpDrive schemas for the six shared types: person, message, thread, work item, repo and event.
- Request builders and a request handler that call the Biscuit client.
- A sink that puts live updates in the cache.
- A best-effort schema for the native type of a connector.

It has no Ember dependency. The store must use the JSON:API cache (`@warp-drive/json-api`).

## Install

```bash
pnpm add @biscuit-ts/millwork @warp-drive/core @warp-drive/json-api @millwork-ts/core @millwork-ts/warp-drive
```

The peers are `@warp-drive/core` 5.8 or later, and `@millwork-ts/core` and
`@millwork-ts/warp-drive` 1.3 or later.

## The store

```ts
import { createClient } from '@biscuit-ts/server/client'
import { biscuitHandler, sharedSchemas } from '@biscuit-ts/millwork'
import { transformations } from '@millwork-ts/warp-drive'
import { useRecommendedStore } from '@warp-drive/core'
import { JSONAPICache } from '@warp-drive/json-api'

const client = createClient({ baseUrl: '/biscuit' })

// Make the schemas first: `transformations()` reads the codecs that they register.
const schemas = sharedSchemas()

export default useRecommendedStore({
  cache: JSONAPICache,
  handlers: [biscuitHandler(client)],
  schemas,
  transformations: transformations(),
})
```

For a store that exists already, call `registerBiscuitSchemas(store)` one time. It takes a
store or `store.schema`. It registers the schemas and each Millwork Transformation that the
store does not have. A Transformation of the app with the same name stays.

Put `biscuitHandler` before the `Fetch` handler. It answers only `biscuit:` URLs. Each other
request goes to the next handler.

## Requests

```ts
import { findRecord, linksOf, queryRecords, type BiscuitWorkItem } from '@biscuit-ts/millwork'

const { content } = await store.request(
  queryRecords<BiscuitWorkItem>({ type: 'work-item', shared: true }, { include: true }),
)
const item = content.data[0]
item.title // 'Fix login'
item.state // 'open' | 'in-progress' | 'done' | 'cancelled'
item.createdAt // a frozen Date
item.authorRecord?.name // 'Grace Hopper'

const next = await content.next() // the next page, when the query has more

const one = await store.request(
  findRecord<BiscuitWorkItem>({ connector: 'linear', type: 'issue', id: 'ENG-42' }),
)
const links = await store.request(linksOf({ connector: 'linear', type: 'issue', id: 'ENG-42' }))
```

| Builder                         | The client call        | The records                                   |
| ------------------------------- | ---------------------- | --------------------------------------------- |
| `queryRecords(query, options?)` | `client.query`         | Shared with `shared: true`. Native otherwise. |
| `findRecord(ref, options?)`     | `client.records.get`   | Shared when the record has a shared type.     |
| `linksOf(ref)`                  | `client.records.links` | `biscuit-link` records.                       |

Options:

- `view: 'shared' | 'native'` picks the resource. A native record needs a native schema.
- `include: true` also loads the records that the refs of the answer point at. It makes one
  more query for each connector and type of the refs.

A missing record makes `findRecord` reject with a `RecordNotFoundError` (`status` 404).

The handler takes any object with `query`, `records.get` and `records.links`. So a test can
give a fake client.

### Identity

- A record has one identity: its resource type and its id. A page, `findRecord`, a
  relationship and a live update give the same object.
- The URL of a request is its cache key. Two equal queries have the same URL: the order of the
  keys does not count. Each page has its own URL, because the cursor is in the query.

## The resources

| Resource | Type                         | Id                                            |
| -------- | ---------------------------- | --------------------------------------------- |
| Shared   | `biscuit-<shared type>`      | `<connector>:<type>:<id>`                     |
| Native   | `biscuit-<connector>-<type>` | The id of the record in the service.          |
| Link     | `biscuit-link`               | The two shared ids, the relation, the source. |

The type names are the functions of `@biscuit-ts/dovetail/names`. The attributes are the
attributes that `liveMirror` of `@biscuit-ts/dovetail` publishes.

```ts
import { parseResourceId, resourceId, toDocument, toResource } from '@biscuit-ts/millwork'

resourceId({ connector: 'linear', type: 'issue', id: 'ENG-42' }) // 'linear:issue:ENG-42'
parseResourceId('linear:issue:ENG-42') // { connector: 'linear', type: 'issue', id: 'ENG-42' }

toResource(record) // the shared resource, or the native one for a record with no shared type
toResource(record, { view: 'native' })
toDocument(page) // { data, meta: { cursor } }
```

`resourceId` escapes a `:` and a `%` in the connector and in the type (`%3A`, `%25`). The
record id is the rest of the text, as it is. So each id reads back.

### Shared records

Each shared record has `id`, `url`, `title`, `updatedAt`, `connector`, `nativeType` and
`nativeId`, and the fields of its shared type in `@biscuit-ts/core`.

- `updatedAt`, `createdAt`, `closedAt`, `sentAt` and `startedAt` use a Millwork date codec.
- `state` of a work item uses an enum codec. An unknown state reads as `undefined`.
- A record is read-only. A write throws.
- A field that the record does not have reads as `null`, or as `undefined` for a codec field.

A ref field is there two times. The attribute is the ref. The relationship is the record:

| Ref attribute | Relationship      | Points at                         |
| ------------- | ----------------- | --------------------------------- |
| `author`      | `authorRecord`    | A person.                         |
| `thread`      | `threadRecord`    | A thread, or another shared type. |
| `assignees`   | `assigneeRecords` | People.                           |
| `repo`        | `repoRecord`      | A repo.                           |

A relationship is `null` when the store does not have the record. Load it with
`include: true` or with `findRecord`. A member of `assigneeRecords` that is not loaded is a
record with an `id` and no other value.

A ref does not say the shared type of its record. The thread of a Linear comment is an issue: a
work item. The handler learns the type of each record that it reads. To tell it before the
first request, give the connectors:

```ts
import { types } from '@biscuit-ts/linear'
import { biscuitHandler, typeIndex } from '@biscuit-ts/millwork'

const sharedTypeOf = typeIndex({ id: 'linear', types })
biscuitHandler(client, { sharedTypeOf })
```

With no answer, `author` and `assignees` point at a person, `thread` at a thread and `repo` at
a repo.

### Dates

Millwork core has no date type. The default codec is `datetime` of this package
(`biscuit:datetime`). It reads RFC 3339 text and gives a frozen `Date`: each setter throws. To
get the values of a Millwork date package, give its codec:

```ts
import { datetime } from '@millwork-ts/luxon'

sharedSchemas({ datetime }) // or registerBiscuitSchemas(store, { datetime })
```

A bad date reads as `undefined`, and Millwork reports it through `onInvalid`.

## Live updates

```ts
import { applyRemove, applyRemoveResource, applyResources, applyUpsert } from '@biscuit-ts/millwork'

applyUpsert(store, record) // a StoredRecord
applyRemove(store, { connector: 'linear', type: 'issue', id: 'ENG-42' })

// The resources of the Dovetail feed, as `liveMirror` publishes them:
applyResources(store, document.data)
applyRemoveResource(store, { type: 'biscuit-work-item', id: 'linear:issue:ENG-42' })
```

- `applyUpsert` writes the shared resource, and the native resource when the store has its
  schema. Each open record shows the new values. A record with `deleted: true` goes out.
- `applyResources` adds the relationships to each shared resource of the feed first.
- `applyRemove` takes the record out of the cache, and out of each list of a `queryRecords`
  request of this store.
- A new record does not go into a list that is open. Run the query again for that.

Use these functions, not a plain `store.push`. WarpDrive merges a pushed resource into the
record. So a field that the record lost would keep its last value. The functions set each such
field to `null` (`completeResource`).

## Native types

```ts
import { linear } from '@biscuit-ts/linear'
import { nativeSchema, nativeSchemas, registerBiscuitSchemas } from '@biscuit-ts/millwork'

registerBiscuitSchemas(store, {
  schemas: nativeSchemas(linear, { samples: { issue: someIssue.data } }),
})

const { content } = await store.request(queryRecords({ connectors: ['linear'], type: 'issue' }))
content.data[0].state.name // 'In Progress': `state` is a Millwork shape
```

`nativeSchema(connector, nativeType, options?)` is **best effort**. It reads
`NativeType.schema`. For a type with no JSON Schema, give `options.sample`: one `data` of the
type. With neither, the record has only `url`, `title` and `updatedAt`.

- A scalar is a plain field. Text with `format: 'date-time'` uses the date codec.
- An object with `properties` is a Millwork shape. A list of such objects is a shape array.
- A local `$ref` and a nullable `anyOf` are followed.
- Each other schema is a plain field with the raw JSON: `allOf`, a union, a remote `$ref`, a
  list of scalars, a map, and an object with a property that has the name of a `Shape` member.
- A native `id` or `type` field has the name `nativeId` or `nativeType`.
- `url`, `title` and `updatedAt` are the values of the record, not of the native data.
- Nothing is checked. WarpDrive throws when you read a field that the schema does not have. A
  schema from a sample has only the fields of the sample.

## Tests without Ember

The tests of this package run a real WarpDrive store in vitest. See `vitest.config.ts` and
`tests/-helpers.ts`: two aliases stand in for `@embroider/macros` and `@ember/debug`, and
`setupSignals` gets hooks that do not render.

## License

MIT
