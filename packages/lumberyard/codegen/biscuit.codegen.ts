import { defineConfig } from '@biscuit-ts/codegen'

// The codegen config of the Lumberyard connector. `pnpm --filter @biscuit-ts/lumberyard run codegen`
// reads `../schema/openapi.json` (a copy of `contract/openapi.json` of Lumberyard) and writes
// `../src/.generated`. The reviewed titles and descriptions are in `src/actions.ts`.

const NAMES: Readonly<Record<string, string>> = {
  listThreads: 'lumberyard.threads.list',
  listDocuments: 'lumberyard.documents.list',
}

export default defineConfig({
  connector: 'lumberyard',
  source: { path: '../schema/openapi.json' },
  out: '../src/.generated',
  openapi: {
    name: op => NAMES[op.operationId ?? ''],
    // An agent token cannot call these two. `src/skipped.ts` gives the reason of each.
    exclude: ['getMe', 'publishDocument'],
    // `page` of `GET /api/threads` is a page id, not a page number. No route has pages.
    pagination: () => undefined,
  },
  emit: { defs: 'shared', types: true },
})
