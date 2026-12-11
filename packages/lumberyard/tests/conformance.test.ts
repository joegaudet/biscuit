import { readFileSync } from 'node:fs'
import { readOpenApi } from '@biscuit-ts/codegen'
import { FAKE_ACCESS_TOKEN } from '@biscuit-ts/test-support'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { createLumberyard } from '../src/index.js'
import {
  ACCOUNT,
  BASE_URL,
  NOTE_DRAFT,
  ORG,
  PRD,
  T_OPEN,
  lumberyardRoutes,
  world,
} from './fake-lumberyard.js'

const schemaFile = new URL('../schema/openapi.json', import.meta.url).pathname
const schemaText = readFileSync(schemaFile, 'utf8')

// One change to the contract, for the check of the fixtures only. The contract says that
// `data` of a `UserLink` is an object. The server writes `data: null` for a thread that
// nobody resolved (`ref()` in server/src/jsonapi.ts). The fixtures follow the server.
interface Loose {
  components: { schemas: { UserLink: { properties: { data: unknown } } } }
}
const openapi = JSON.parse(schemaText) as Loose
openapi.components.schemas.UserLink.properties.data = {
  oneOf: [{ $ref: '#/components/schemas/UserIdentifier' }, { type: 'null' }],
}
// Each operation of `contract/openapi.json`, with no exclude: 4.
const schemaOperations = readOpenApi(schemaText, { connector: 'lumberyard' }).map(
  operation => operation.operation ?? operation.name,
)

connectorConformance(createLumberyard({ appUrls: [BASE_URL] }), {
  // The suite connects with its own fake token, so the fake server accepts that one too.
  routes: service => void lumberyardRoutes(service, world(), [FAKE_ACCESS_TOKEN]),
  service: {
    baseUrl: BASE_URL,
    // Each answer of a route of the contract is checked against `contract/openapi.json`.
    openapi,
    // In the route table of the server, not in the contract file. The probe is of the suite.
    openapiIgnore: ['/api/index', '/api/documents/{id}', '/__biscuit_probe__'],
  },
  settings: { baseUrl: BASE_URL, org: ORG },
  connection: { account: ACCOUNT, meta: { baseUrl: BASE_URL, org: ORG } },
  schemaOperations,
  actionSamples: {
    'lumberyard.threads.list': { page: PRD, state: 'open' },
    'lumberyard.documents.list': {},
    'lumberyard.documents.get': { id: NOTE_DRAFT },
    'lumberyard.index.get': {},
  },
  // Lumberyard has no pages: one read gives the whole list.
  sync: { threads: { singlePage: true }, documents: { singlePage: true } },
  referenceSamples: [
    {
      text: `See ${BASE_URL}/${ORG}/p/${PRD}?thread=${T_OPEN}.`,
      ref: { connector: 'lumberyard', type: 'thread', id: T_OPEN },
    },
    {
      text: `An old link: ${BASE_URL}/p/${PRD}?section=summary&thread=${T_OPEN}`,
      ref: { connector: 'lumberyard', type: 'thread', id: T_OPEN },
    },
    {
      text: `The note ${BASE_URL}/${ORG}/notes/${NOTE_DRAFT} is a draft.`,
      ref: { connector: 'lumberyard', type: 'document', id: NOTE_DRAFT },
    },
    { text: `A page with no thread: ${BASE_URL}/${ORG}/p/${PRD}`, ref: null },
    { text: `https://elsewhere.invalid/${ORG}/notes/${NOTE_DRAFT}`, ref: null },
    { text: `${BASE_URL}/${ORG}/notes/new`, ref: null },
  ],
})
