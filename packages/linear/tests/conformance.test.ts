import { parse } from 'graphql'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { linear, createLinear } from '../src/index.js'
import { envelope, ORG_ID, SDL, WEBHOOK_SECRET, webhookData } from './fixtures.js'
import { routes } from './routes.js'

/** The parity ids of the schema: `Query.<field>` and `Mutation.<field>`. */
function schemaOperations(sdl: string): string[] {
  const out: string[] = []
  for (const definition of parse(sdl).definitions) {
    if (definition.kind !== 'ObjectTypeDefinition') continue
    const root = definition.name.value
    if (root !== 'Query' && root !== 'Mutation') continue
    for (const field of definition.fields ?? []) out.push(`${root}.${field.name.value}`)
  }
  return out
}

const webhookFixtures = Object.entries(webhookData).flatMap(([type, data]) => [
  { name: `${type} update`, body: envelope(type, 'update', data) },
  { name: `${type} remove`, body: envelope(type, 'remove', data) },
])

connectorConformance(createLinear({ teamKeys: ['ENG', 'OPS'] }), {
  routes,
  // With the schema file, the fake service checks each document and each fixture against it.
  service: SDL === undefined ? {} : { graphqlSchema: SDL },
  ...(SDL === undefined ? {} : { schemaOperations: schemaOperations(SDL) }),
  secrets: { signingSecret: WEBHOOK_SECRET },
  // Two records in a page, so each list of the fixtures has two pages or more.
  settings: { pageSize: 2 },
  connection: { account: ORG_ID, meta: { urlKey: 'acme' } },
  webhook: { scheme: 'linear', secret: WEBHOOK_SECRET, minChanges: 1 },
  webhookFixtures,
  actionSamples: {
    'linear.issues.list': { first: 2, filter: { team: { key: { eq: 'ENG' } } } },
    'linear.issue.get': { id: 'ENG-42' },
    'linear.viewer.get': {},
    'linear.comment.create': { input: { issueId: 'ENG-42', body: 'Shipped.' } },
    'linear.issue.archive': { id: 'ENG-42' },
  },
  referenceSamples: [
    {
      text: 'See https://linear.app/acme/issue/ENG-42/fix-login for details.',
      ref: { connector: 'linear', type: 'issue', id: 'ENG-42' },
    },
    { text: 'Fixed in ENG-7.', ref: { connector: 'linear', type: 'issue', id: 'ENG-7' } },
    { text: 'The file is UTF-8 with a SHA-256 sum.', ref: null },
    { text: 'https://example.com/acme/issue/ENG-42', ref: null },
  ],
})

// The default connector has the same parts. Only the key reference differs.
connectorConformance(linear, {
  skip: [
    // The suite above runs these with the fake service. Here: the static checks only.
    'auth.oauth',
    'auth.token',
    'http.origin',
    'http.refresh',
    'http.leak',
    'webhooks.signature',
    'webhooks.delivery',
    'webhooks.changes',
    'sync.pull',
    'sync.resume',
    'sync.fetch',
    'parity',
  ],
  referenceSamples: [
    {
      text: '<https://linear.app/acme/issue/eng-42/fix-login>',
      ref: { connector: 'linear', type: 'issue', id: 'ENG-42' },
    },
    { text: 'Fixed in ENG-7.', ref: null },
  ],
})
