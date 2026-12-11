// tests/conformance.test.ts of a connector package: the suite that each connector must pass.
import { cursorPages, fixture, type FakeService } from '@biscuit-ts/test-support'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { acme } from '../connector/acme.ts'

// A hand-made payload proves nothing about a service. Label it, and never call it `recorded`.
const handMade = { kind: 'hand-made' } as const
const issue = (id: string) => ({
  id,
  title: `Issue ${id}`,
  body: 'The webhook does not retry.',
  state: 'open',
  updated_at: '2026-12-11T10:00:00Z',
})
const issues = ['1', '2', '3'].map(issue)

connectorConformance(acme, {
  // The routes of the fake service. They run again for each check.
  routes: (service: FakeService) =>
    service
      .on('GET', '/me', fixture({ workspace: 'w-1', name: 'Acme Inc' }, handMade))
      .on('GET', '/issues', cursorPages(issues))
      .on('GET', '/issues/{id}', request => issue(request.params['id']!))
      .on('POST', '/issues', request => ({ ...issue('4'), ...(request.body as object) })),
  secrets: { webhookSecret: 'fake-webhook-secret' },
  // The operation ids of the schema. Each one needs an action or a `skipped` entry.
  schemaOperations: ['POST /issues'],
  actionSamples: { 'acme.issues.get': { id: '1' } },
  webhook: { scheme: 'github', secret: 'fake-webhook-secret' },
  webhookFixtures: [
    {
      name: 'issue-opened',
      headers: { 'x-acme-delivery': 'd-1' },
      body: { workspace: 'tenant-account', issue: issue('9') },
    },
  ],
  sync: { issues: { refetch: { connector: 'acme', type: 'issue', id: '1' } } },
  referenceSamples: [
    {
      text: 'See https://acme.test/issues/42',
      ref: { connector: 'acme', type: 'issue', id: '42' },
    },
    { text: 'See https://example.test/issues/42', ref: null },
  ],
})
