# Biscuit

Biscuit connects an app and its agents to the services a team uses. An agent reads and writes
GitHub, Slack, Linear, Notion, Benchdog, Kiln and Lumberyard through typed tools. A Postgres
mirror keeps a linked, searchable copy of the data. An Ember app gets typed records, live
updates and UI.

Biscuit is a library and a server runtime. It runs in the stack of the host app, with the
database of the host app. The host app owns the policy.

- Site: https://ember-workbench.dev/biscuit/
- Guide: https://ember-workbench.dev/biscuit/guide/
- Plan: [`docs/prd/2026-12-11-biscuit-plan.md`](docs/prd/2026-12-11-biscuit-plan.md)

## Status

Biscuit is a 0.x preview.

- The packages are on npm under `@biscuit-ts`, and the gem `biscuit-ts-rails` is on RubyGems.
  The Python package `biscuit-django` is not published yet.
- Nobody has run a connector against a live service. Each test uses a fake `fetch` and
  fixtures built from the schema of the service.
- Each connector README lists what is not verified, and its limits. Find the section "Not
  verified", "Limits" or "What the connector cannot do today". Read it before you rely on a
  connector.
- The API can change in any 0.x release.

## Packages

Each package has a README with its public API.

| Package                                                       | Job                                                                                       |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`@biscuit-ts/core`](packages/core/README.md)                 | The connector SDK and the runtime: actions, connectors and policy hooks.                  |
| [`@biscuit-ts/store`](packages/store/README.md)               | The Postgres mirror, the link tables, search and the encrypted token store.               |
| [`@biscuit-ts/server`](packages/server/README.md)             | The web process: OAuth, webhooks and the action and query API.                            |
| [`@biscuit-ts/worker`](packages/worker/README.md)             | The worker process: backfill, polling, refetch and the sync status.                       |
| [`@biscuit-ts/tools`](packages/tools/README.md)               | Actions and queries as tool definitions for agent SDKs.                                   |
| [`@biscuit-ts/mcp`](packages/mcp/README.md)                   | Serves the same tools as an MCP server.                                                   |
| [`@biscuit-ts/codegen`](packages/codegen/README.md)           | Reads OpenAPI and GraphQL schemas and writes the actions of a connector.                  |
| [`@biscuit-ts/ical`](packages/ical/README.md)                 | iCalendar events: parse, write, and expand a recurrence in a time zone.                   |
| [`@biscuit-ts/test-support`](packages/test-support/README.md) | Fake servers, fixtures and the conformance suite for connectors.                          |
| [`@biscuit-ts/github`](packages/github/README.md)             | The GitHub connector.                                                                     |
| [`@biscuit-ts/slack`](packages/slack/README.md)               | The Slack connector.                                                                      |
| [`@biscuit-ts/linear`](packages/linear/README.md)             | The Linear connector.                                                                     |
| [`@biscuit-ts/notion`](packages/notion/README.md)             | The Notion connector.                                                                     |
| [`@biscuit-ts/benchdog`](packages/benchdog/README.md)         | The Benchdog connector.                                                                   |
| [`@biscuit-ts/kiln`](packages/kiln/README.md)                 | The Kiln connector. It reads GitHub through the model of Kiln and has no writes.          |
| [`@biscuit-ts/lumberyard`](packages/lumberyard/README.md)     | The Lumberyard connector.                                                                 |
| [`@biscuit-ts/ember`](packages/ember/README.md)               | Ember: reactive resources, the connect flow, the sync status panel and the approval card. |
| [`@biscuit-ts/millwork`](packages/millwork/README.md)         | Records as typed WarpDrive records, with Millwork codecs.                                 |
| [`@biscuit-ts/dovetail`](packages/dovetail/README.md)         | Live updates of the mirror through Dovetail.                                              |
| [`@biscuit-ts/marquetry`](packages/marquetry/README.md)       | Marquetry: catalog entries, the approval card and tool components for a chat.             |
| [`@biscuit-ts/cli`](packages/cli/README.md)                   | The `biscuit` CLI. It copies a connector or a component into your app, as shadcn/ui does. |
| [`biscuit-ts-rails`](ruby/biscuit-ts-rails/README.md)         | A thin Rails client of the Biscuit server. A Ruby gem.                                    |
| [`biscuit-django`](python/biscuit-django/README.md)           | A thin Django client of the Biscuit server. A Python package.                             |

## Build and test

Use pnpm and Node 22.12 or later. Packages import the built output of each other, so build
before you test.

```bash
pnpm install
pnpm format:check
pnpm build
pnpm lint
pnpm typecheck
pnpm test
pnpm test:ember   # QUnit in headless Chrome, through test-app/
```

The Rails and Django clients have their own checks. The first needs Ruby 3.3 or later and
`bundle install` in `ruby/biscuit-ts-rails`. The second needs [uv](https://docs.astral.sh/uv/).

```bash
sh ruby/check.sh     # rubocop, steep, rspec
sh python/check.sh   # ruff, mypy, pytest
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest: the website, the guide and the release steps.

## Licence

MIT. See [LICENSE](LICENSE).
