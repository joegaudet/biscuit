// Synthetic data for the tests. Each shape follows `packages/core/src/types.ts` and the
// answers of `packages/server/src/api.ts`. The API mock checks each answer against
// `@biscuit-ts/server/openapi.json`, so a fixture that the server could not send fails a test.
// No value here is a recording of a real service.
import type {
  ActionMeta,
  Approval,
  Connection,
  Link,
  RecordRef,
  StoredRecord,
} from '@biscuit-ts/core'
import type { ConnectorSummary, SyncStatus } from '@biscuit-ts/server/client'

export const NOW = '2026-12-11T10:00:00.000Z'

export function connector(overrides: Partial<ConnectorSummary> = {}): ConnectorSummary {
  return {
    id: 'github',
    name: 'GitHub',
    description: 'Issues, pull requests and repos.',
    auth: [
      { index: 0, type: 'oauth2', kind: 'user', flow: 'redirect' },
      { index: 1, type: 'custom', kind: 'install', label: 'GitHub App', flow: 'redirect' },
    ],
    actions: 12,
    risks: { read: 6, write: 3, destructive: 1, public: 2 },
    types: 2,
    nativeTypes: [
      { name: 'issue', title: 'Issue', shared: 'work-item' },
      { name: 'repository', title: 'Repository', shared: 'repo' },
    ],
    connections: 0,
    webhooks: true,
    ...overrides,
  }
}

export const github = connector()
export const linear = connector({
  id: 'linear',
  name: 'Linear',
  description: 'Issues and projects.',
  auth: [{ index: 0, type: 'token', kind: 'user', label: 'API key', flow: 'token' }],
})
export const kiln = connector({
  id: 'kiln',
  name: 'Kiln',
  description: 'Builds.',
  auth: [{ index: 0, type: 'custom', kind: 'install', label: 'Service account', flow: 'none' }],
})

export function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: 'conn-1',
    tenant: 'acme',
    connector: 'github',
    kind: 'user',
    userId: 'u1',
    account: 'octocat',
    accountLabel: 'octocat',
    status: 'live',
    scopes: ['repo'],
    meta: {},
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

export function syncState(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return {
    connectionId: 'conn-1',
    resource: 'issues',
    phase: 'poll',
    records: 1200,
    lastRunAt: '2026-12-11T09:55:00.000Z',
    nextRunAt: '2026-12-11T10:05:00.000Z',
    ...overrides,
  }
}

export function approval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: 'apr-1',
    tenant: 'acme',
    action: 'github.issues.comment',
    input: { repo: 'acme/app', issue: 42, body: 'Thanks. The fix is in the next release.' },
    connectionId: 'conn-1',
    caller: { tenant: 'acme', userId: 'u1', agent: 'triage-agent' },
    risk: 'public',
    reason: 'The policy asks a person for each public write.',
    state: 'pending',
    createdAt: NOW,
    ...overrides,
  }
}

export function actionMeta(overrides: Partial<ActionMeta> = {}): ActionMeta {
  return {
    name: 'github.issues.comment',
    connector: 'github',
    title: 'Comment on an issue',
    description: 'Adds a comment to an issue or a pull request.',
    risk: 'public',
    input: { type: 'object' },
    ...overrides,
  }
}

export function stored(overrides: Partial<StoredRecord> = {}): StoredRecord {
  return {
    connector: 'github',
    type: 'issue',
    id: '42',
    data: { number: 42 },
    title: 'The build fails on main',
    url: 'https://github.com/acme/app/issues/42',
    updatedAt: NOW,
    tenant: 'acme',
    connectionId: 'conn-1',
    syncedAt: NOW,
    shared: {
      type: 'work-item',
      title: 'The build fails on main',
      key: '#42',
      state: 'open',
      stateLabel: 'open',
      kind: 'issue',
      labels: ['bug'],
    },
    ...overrides,
  }
}

export const refOf = (record: RecordRef): RecordRef => ({
  connector: record.connector,
  type: record.type,
  id: record.id,
})

export function link(from: RecordRef, to: RecordRef): Link {
  return { from: refOf(from), to: refOf(to), relation: 'mentions', source: 'url' }
}

/** An RFC 9457 problem, as the server writes it. */
export function problemOf(status: number, code: string, detail: string) {
  return {
    type: `https://ember-workbench.dev/biscuit/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title: code,
    status,
    detail,
    code,
  }
}
