# @biscuit-ts/codegen

Reads the API schema of a service and writes the generated base of a Biscuit connector.
It writes one data action for each operation of the schema.
So write parity with the schema is mechanical.

Inputs: OpenAPI 3.0 and 3.1 (JSON or YAML), Swagger 2.0, and GraphQL SDL.
Output: `RestOperation` and `GraphqlOperation` data from `@biscuit-ts/core`, as TypeScript modules.
`restAction` and `graphqlAction` in core turn the data into actions.

## The CLI

Write a `biscuit.codegen.ts` (or `.mjs`, or `.json`) file:

```ts
import { defineConfig } from '@biscuit-ts/codegen'

export default defineConfig({
  connector: 'github',
  source: { path: 'schema/api.github.com.json' },
  out: 'src/generated',
  openapi: {
    risk: op => (op.operationId === 'issues/create-comment' ? 'public' : undefined),
  },
})
```

Then run the CLI:

```sh
biscuit-codegen            # writes the files
biscuit-codegen --check    # writes nothing, and fails when the files on disk are stale
biscuit-codegen --config other.config.mjs
```

A config file can export a list of configs, one for each connector.
`source.kind` is `openapi` or `graphql`. The default comes from the file extension.
The CLI removes a generated file that the output does not have any more.
It does not touch a file that it did not write.

## The API

### `readOpenApi(document, options)`

```ts
import { readOpenApi } from '@biscuit-ts/codegen'

const operations = readOpenApi(text, { connector: 'slack', omitParams: ['token'] })
```

`document` is the parsed document, or its JSON or YAML text. It returns `RestOperation[]`.

- **Name.** The default is `<connector>.<group>.<verb>` from the `operationId`.
  The id splits at `/`, `.`, `:` and `_`. Each part goes to camel case.
  `issues/list-for-repo` gives `github.issues.listForRepo`.
  An id with one part gets the first tag as its group, or else the first part of the path.
  A second action with the same name gets `2` at the end, and `warn` gets a message.
- **Risk.** GET gives `read`. DELETE gives `destructive`.
  A write whose name has `delete`, `remove`, `destroy`, `archive` or `purge` gives `destructive`.
  Each other write gives `write`. The default never gives `public`: set it with `risk`.
- **Input.** One flat object. Its keys are the path, query and header parameters, and the
  properties of the body. `params` records the location of each key.
  The body stays whole under `bodyKey` when it is not a plain object, or when one of its
  properties has the name of a parameter.
- **Schemas.** Each `input` and `output` is a JSON Schema 2020-12 that stands alone.
  Each `$ref` points into `$defs`, and `$defs` holds only the definitions that the schema needs.
  The reader converts `nullable`, `x-nullable`, boolean `exclusiveMinimum` and `type: file`.
  It drops each keyword that is not JSON Schema (`example`, `xml`, `discriminator`, `x-*`).
- **Encoding.** A form body gives `encoding: 'form'`. A multipart body gives `'multipart'`.
  Swagger 2 `in: formData` and `in: body` parameters become the body.
- **Output.** The first 2xx response with a JSON schema.
- **Scopes.** From `security` of the operation, or of the document.
- **Pagination.** `page` (with `per_page`) gives the `page` style. A cursor parameter with a
  next cursor in the output gives the `cursor` style. A `Link` response header gives `link-header`.
- **Parity id.** `operation` is `METHOD /path`, as the schema writes the path.

Options:

| Option                     | Use                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `connector`                | The connector id. Required.                                                                                                            |
| `name(op, defaultName)`    | Names an action. Return `undefined` to keep the default.                                                                               |
| `risk(op, defaultRisk)`    | Sets the risk. Return `undefined` to keep the default.                                                                                 |
| `include`, `exclude`       | A function, or a list of strings and patterns. A string can have `*`. They match the parity id, the `operationId` or the default name. |
| `pagination(op, detected)` | Changes the pagination. Return `undefined` for none.                                                                                   |
| `omitParams`               | Parameter names to leave out, or a function. Use it for a credential or a version header.                                              |
| `file`                     | The path of the schema file. A `$ref` to another file starts there.                                                                    |
| `pathPrefix`               | Text to put before each path.                                                                                                          |
| `output`                   | `false` leaves the output schemas out.                                                                                                 |
| `warn(message)`            | Gets each warning.                                                                                                                     |

The reader skips HEAD, OPTIONS and TRACE operations, and cookie parameters. The contract has
no place for them.

### `readGraphql(sdl, options)`

```ts
import { readGraphql } from '@biscuit-ts/codegen'

const operations = readGraphql(sdl, { connector: 'linear', depth: 1 })
```

It returns one `GraphqlOperation` for each field of `Query` and `Mutation`.

- **Document.** The variables are the arguments of the field. The selection set has the
  scalars and enums of the return type, and of each nested object down to `depth` (default 1).
  A `*Connection` type gives `nodes { ... } pageInfo { hasNextPage endCursor }`.
  A union gives `__typename` and one fragment for each member.
  The document leaves out deprecated fields, fields with a required argument and nested
  connections.
- **Input.** From the argument types. A non-null argument is required. Input objects and enums
  go into `$defs`.
- **Output.** Built from the selection set, so it matches the data that the document returns.
- **Name.** A query is `<connector>.<field>.list` for a connection, or else `.get`.
  A mutation splits at its first verb: `issueCreate` gives `linear.issue.create`.
- **Risk.** A query gives `read`. A mutation follows the same name rule as REST.
- **Pagination.** `first` and `after` on a connection give the `cursor` style.
- **Parity id.** `Query.<field>` or `Mutation.<field>`.

Extra options: `depth`, `scalars` (the JSON Schema of each custom scalar; the default accepts
any value) and `deprecatedFields`.

### `emitManifest(operations, options)`

Returns `Map<fileName, source>`. It does not write to disk.

```ts
const files = emitManifest(operations, { defs: 'shared', types: true })
```

It writes one module for each group (the second part of the name), and `index.ts`.
Each module exports `readonly OperationManifest[]`. `index.ts` exports each group and
`operations`, which holds them all.

- `defs: 'inline'`: each schema holds its own `$defs`. Each file is plain data.
- `defs: 'shared'`: `defs.ts` holds each definition once. A schema gets its `$defs` from the
  `defs()` function of that module when the module loads. The data is the same.
- `defs: 'auto'` (default): `shared` when the inline definitions are more than `sharedAbove` bytes.
- `maxFileBytes`: a larger group splits into parts (`repos.1.ts`, `repos.2.ts`).
- `group(operation)`: changes the group of an action.
- `types: true`: also writes `types.ts`.
- `importExtension`: the extension of relative imports. Default `.js`.

### `emitTypes(operations, options)`

Returns TypeScript source: an input type and an output type for each action, one type for each
shared definition, and `ActionMap`.

```ts
import type { ActionMap } from './generated/types.js'

type Input = ActionMap['github.issues.create']['input']
// { owner: string; repo: string; title: string | number; body?: string; ... }
```

Options: `comments` (default `true`) and `mapName` (default `ActionMap`).

### `parity(schemaOperations, connectorActions, skipped)`

Compares by `operation`. It returns `{ missing, extra, ok }`.

```ts
const writes = operations.filter(operation => operation.risk !== 'read')
const result = parity(writes, connector.actions, connector.skipped)
// result.missing: schema operations with no action and no skip entry
// result.extra: operations of an action or a skip entry that the schema does not have
```

An action with no `operation` does not count.

### Other exports

`generate(config, cwd)`, `staleFiles(out, files)`, `writeFiles(out, files)` and `runCli(argv)`
are the parts of the CLI. `defaultRisk`, `destructiveName`, `restName` and `graphqlName` are the
default rules, for use in an override. `parseDocument(text)` parses JSON or YAML.

## Tests

`pnpm --filter @biscuit-ts/codegen test` runs the unit tests and the integration tests.
The integration tests read the real schemas of GitHub, Slack, Notion, Linear and Benchdog.
The schema files are not in the repo. Set `BISCUIT_SCHEMAS` to their folder
(default `/home/user/biscuit-schemas`) and `BISCUIT_BENCHDOG_SPEC` to the Benchdog file.
A test with no schema file is skipped, and the run prints a `SKIPPED` line.
