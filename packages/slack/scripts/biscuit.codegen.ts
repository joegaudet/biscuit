// The config of `biscuit-codegen` for Slack. Run: pnpm --filter @biscuit-ts/slack run codegen
//
// The source is the OpenAPI file that `scripts/extract.ts` writes from the official SDK types.
// That file carries the reviewed risk and the pagination of each method in `x-biscuit`
// (see scripts/lib/classify.ts), so this config only passes them on.
import { defineConfig } from '@biscuit-ts/codegen'
import type { Pagination, Risk } from '@biscuit-ts/core'

interface Extension {
  readonly status?: 'action' | 'skipped'
  readonly risk?: Risk
  readonly pagination?: Pagination
}

function extension(raw: Readonly<Record<string, unknown>>): Extension {
  return (raw['x-biscuit'] ?? {}) as Extension
}

export default defineConfig({
  connector: 'slack',
  source: { path: '../schema/.generated/web-api.openapi.json', kind: 'openapi' },
  out: '../src/.generated',
  openapi: {
    // The base URL of the connector is `https://slack.com`: the OAuth token URL is on the same
    // origin, below `/api`, as each method is.
    pathPrefix: '/api',
    // A skipped method has no action. `src/skipped.ts` lists each one with its reason.
    exclude: operation => extension(operation.raw).status === 'skipped',
    risk: operation => extension(operation.raw).risk,
    pagination: operation => extension(operation.raw).pagination,
  },
  emit: { defs: 'shared', types: true },
})
