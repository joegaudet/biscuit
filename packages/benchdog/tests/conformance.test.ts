import { readFileSync } from 'node:fs'
import { readOpenApi } from '@biscuit-ts/codegen'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { createBenchdog } from '../src/index.js'
import {
  ACCOUNT,
  BASE_URL,
  DASHBOARD_URL,
  VECTOR_ENTRIES,
  WEBHOOK_SECRET_VALUE,
  benchdogRoutes,
  entry,
} from './fake-benchdog.js'

const schemaFile = new URL('../schema/openapi.yaml', import.meta.url).pathname
// Each operation of the OpenAPI document, with no exclude: 65.
const schemaOperations = readOpenApi(readFileSync(schemaFile, 'utf8'), {
  connector: 'benchdog',
  file: schemaFile,
}).map(operation => operation.operation ?? operation.name)

const connector = createBenchdog({ dashboardUrls: [DASHBOARD_URL], linkEnvironment: 'production' })

connectorConformance(connector, {
  routes: service => {
    benchdogRoutes(service)
  },
  // The base URL is a fact of the connection, so the fake service needs it here.
  service: { baseUrl: BASE_URL },
  settings: { baseUrl: BASE_URL, dashboardUrl: DASHBOARD_URL, auditPageSize: 2 },
  connection: { account: ACCOUNT, meta: { baseUrl: BASE_URL, dashboardUrl: DASHBOARD_URL } },
  secrets: { webhookSecret: WEBHOOK_SECRET_VALUE },
  // A POST that changes nothing: it explains one authz decision.
  readExceptions: ['benchdog.authz.explain'],
  schemaOperations,
  actionSamples: {
    'benchdog.meta.me': {},
    'benchdog.environments.list': {},
    'benchdog.flags.list': { env: 'production' },
    'benchdog.flags.get': { env: 'production', key: 'new-checkout' },
    'benchdog.audit.list': { env: 'production', limit: 2 },
  },
  webhook: { scheme: 'benchdog', secret: WEBHOOK_SECRET_VALUE, minChanges: 1 },
  webhookFixtures: [
    { name: 'flag.create (spec vector 1)', body: VECTOR_ENTRIES[0], query: { account: ACCOUNT } },
    { name: 'flag.update (spec vector 2)', body: VECTOR_ENTRIES[1], query: { account: ACCOUNT } },
    {
      name: 'flag.delete (hand-made)',
      body: entry('production', 9, {
        flag: 'old-banner',
        action: 'flag.delete',
        before: { key: 'old-banner' },
      }),
      query: { account: ACCOUNT },
    },
    {
      name: 'segment.update (hand-made)',
      body: entry('production', 10, {
        segment: 'staff',
        action: 'segment.update',
        after: { expression: { attribute: 'plan', op: 'eq', value: 'pro' } },
      }),
      query: { account: ACCOUNT },
    },
  ],
  sync: {
    environments: { singlePage: true },
    approvals: { singlePage: true },
  },
  // Flags and audit entries are what a person searches for.
  searchableTypes: ['flag', 'segment', 'audit_entry', 'approval'],
  referenceSamples: [
    {
      text: `See ${DASHBOARD_URL}/#/flags/new-checkout.`,
      ref: { connector: 'benchdog', type: 'flag', id: 'production/new-checkout' },
    },
    { text: 'See https://elsewhere.invalid/benchdog/#/flags/new-checkout', ref: null },
    { text: 'The flag new-checkout is on.', ref: null },
  ],
})
