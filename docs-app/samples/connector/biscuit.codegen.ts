// biscuit.codegen.ts: the config of the codegen CLI.
//   biscuit-codegen            writes the files
//   biscuit-codegen --check    writes nothing, and fails when the files on disk are stale
import { defineConfig } from '@biscuit-ts/codegen'

export default defineConfig({
  connector: 'acme',
  source: { path: 'schema/acme.openapi.json' }, // OpenAPI 3, Swagger 2 or GraphQL SDL
  out: 'src/generated',
  openapi: {
    // The default never gives `public`: say which writes other people see.
    risk: op => (op.operationId === 'issues/create-comment' ? 'public' : undefined),
    // Leave a credential or a version header out of each input.
    omitParams: ['token'],
  },
})
