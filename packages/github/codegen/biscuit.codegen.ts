// The config of `@biscuit-ts/codegen` for GitHub. `run.ts` reads it.
// The schema is not in the repo. `BISCUIT_SCHEMAS` names the folder that holds
// `github/api.github.com.json` (github/rest-api-description, the unversioned description).
import { join, resolve } from 'node:path'
import { defineConfig } from '@biscuit-ts/codegen'
import { paginationOf, riskOf, SKIPPED } from './overrides.ts'

const schemas =
  process.env['BISCUIT_SCHEMAS'] ?? resolve(import.meta.dirname, '../../../../biscuit-schemas')

export default defineConfig({
  connector: 'github',
  source: { path: join(schemas, 'github/api.github.com.json'), kind: 'openapi' },
  out: '../src/.generated',
  openapi: {
    risk: riskOf,
    pagination: paginationOf,
    exclude: Object.keys(SKIPPED),
    // The schema has no credential and no API-version parameter, so `omitParams` has no entry.
  },
  emit: { defs: 'shared' },
})
