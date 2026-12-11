// A fake Benchdog admin API for the tests. No test calls a real Benchdog.
//
// Sources (rule 6):
// - The audit entries 1 and 2 are the examples of `spec/vectors/audit.json` of Benchdog
//   (schema-example), with their real hashes.
// - The other entries, the flags, the segment, the environments and the approval are hand-made.
//   They follow `spec/schema/*.json` and the `components.schemas` of `spec/openapi.yaml`.
// - The paging of `GET /environments/{env}/audit` copies the route of
//   `packages/admin-api/src/index.ts` (newest first, `before` is exclusive, `next` is the `seq`
//   of the last entry of the page when more entries exist).
// - The approval has the shape of the code (`change: { kind, flag }`, `requestedAt`), not the
//   shape of the OpenAPI document (`change: { operation, key, body }`).
import { reply, type FakeRequest, type FakeService } from '@biscuit-ts/test-support'

export const BASE_URL = 'https://app.biscuit-test.invalid/benchdog/api'
export const DASHBOARD_URL = 'https://app.biscuit-test.invalid/benchdog'
export const ACCOUNT = 'app.biscuit-test.invalid/benchdog/api'
export const WEBHOOK_SECRET_VALUE = 'fake-benchdog-webhook-secret-51c2'

export type Entry = Record<string, unknown> & { seq: number; environment: string; action: string }

const hash = (seq: number): string => seq.toString(16).padStart(64, '0')

/** From `spec/vectors/audit.json`, entries 1 and 2. */
export const VECTOR_ENTRIES: Entry[] = [
  {
    seq: 1,
    at: '2026-12-01T12:00:00Z',
    environment: 'production',
    flag: 'new-checkout',
    action: 'flag.create',
    actor: { id: 'user:42', name: 'Joe' },
    source: 'dashboard',
    reason: 'Add the flag',
    before: null,
    after: { key: 'new-checkout', gates: { percentageOfActors: 5 } },
    prevHash: '0000000000000000000000000000000000000000000000000000000000000000',
    hash: 'f4fde9d316f8d0897f6922a3f4c26a1c868218b636d14a956cb50490c1d45de1',
  },
  {
    seq: 2,
    at: '2026-12-02T09:30:00Z',
    environment: 'production',
    flag: 'new-checkout',
    action: 'flag.update',
    actor: { id: 'user:7', name: 'Zoë' },
    source: 'api',
    reason: 'Ramp to 33.333% — see "launch plan"\nstep 2 🚩',
    before: { gates: { percentageOfActors: 5 } },
    after: { gates: { percentageOfActors: 33.333, percentageOfTime: 0.5 } },
    prevHash: 'f4fde9d316f8d0897f6922a3f4c26a1c868218b636d14a956cb50490c1d45de1',
    hash: '5c7c01523af3a8b3ed294e12b459ce80b25e4bed213229f2a420184e6e1cb919',
  },
]

/** Hand-made: one audit entry in the shape of `spec/schema/audit-entry.schema.json`. */
export function entry(environment: string, seq: number, over: Record<string, unknown> = {}): Entry {
  return {
    seq,
    at: `2026-12-${String(2 + seq).padStart(2, '0')}T10:00:00Z`,
    environment,
    action: 'flag.update',
    actor: { id: 'user:7', name: 'Zoë' },
    source: 'api',
    reason: `Change ${seq}`,
    before: null,
    after: null,
    prevHash: hash(seq - 1),
    hash: hash(seq),
    ...over,
  }
}

export interface Approval {
  id: string
  environment: string
  state: string
  requestedBy: string
  requestedAt: string
  reason: string
  decidedBy: null
  change: Record<string, unknown>
}

export interface World {
  environments: { name: string; protected: boolean; promotesTo: string | null }[]
  flags: Record<string, Record<string, Record<string, unknown>>>
  segments: Record<string, Record<string, unknown>>
  audit: Record<string, Entry[]>
  approvals: Record<string, Approval[]>
  /** Environments that answer 403: the user has no role there. */
  forbidden: Set<string>
}

/** A new world: two environments, three flags, one segment, seven audit entries, one approval. */
export function world(): World {
  return {
    environments: [
      { name: 'staging', protected: false, promotesTo: 'production' },
      { name: 'production', protected: true, promotesTo: null },
    ],
    flags: {
      staging: {
        'new-checkout': { key: 'new-checkout', enabled: true, owner: 'team-pay', tags: ['client'] },
        'dark-mode': { key: 'dark-mode', enabled: false },
      },
      production: {
        'new-checkout': {
          key: 'new-checkout',
          enabled: true,
          gates: { percentageOfActors: 33.333, percentageOfTime: 0.5 },
        },
      },
    },
    segments: {
      staging: {},
      production: { staff: { attribute: 'email', op: 'endsWith', value: '@example.com' } },
    },
    audit: {
      staging: [
        entry('staging', 1, {
          flag: 'new-checkout',
          action: 'flag.create',
          after: { key: 'new-checkout', enabled: true, owner: 'team-pay', tags: ['client'] },
        }),
        entry('staging', 2, {
          flag: 'dark-mode',
          action: 'flag.create',
          after: { key: 'dark-mode', enabled: false },
        }),
      ],
      production: [
        ...VECTOR_ENTRIES,
        entry('production', 3, {
          segment: 'staff',
          action: 'segment.create',
          after: { expression: { attribute: 'email', op: 'endsWith', value: '@example.com' } },
        }),
        entry('production', 4, {
          flag: 'new-checkout',
          action: 'flag.update',
          after: {
            key: 'new-checkout',
            enabled: true,
            gates: { percentageOfActors: 33.333, percentageOfTime: 0.5 },
          },
        }),
        entry('production', 5, {
          flag: 'old-banner',
          action: 'flag.create',
          after: { key: 'old-banner' },
        }),
      ],
    },
    approvals: {
      staging: [],
      production: [
        {
          id: '3f0e8a52-6f1d-4c8e-9a51-0d6f6f1b2c11',
          environment: 'production',
          state: 'pending',
          requestedBy: 'user:7',
          requestedAt: '2026-12-05T08:00:00.000Z',
          reason: 'Ramp to 50%',
          decidedBy: null,
          change: {
            kind: 'putFlag',
            flag: { key: 'new-checkout', enabled: true, gates: { percentageOfActors: 50 } },
          },
        },
      ],
    },
    forbidden: new Set(),
  }
}

const problem = (status: number, code: string, title: string) =>
  reply(
    { type: 'about:blank', title, status, code },
    { status, headers: { 'content-type': 'application/problem+json' } },
  )

/** Adds the routes of the fake admin API to a fake service. */
export function benchdogRoutes(service: FakeService, state: World = world()): World {
  const env = (request: FakeRequest): string => request.params.env ?? ''
  const guard = (request: FakeRequest) => {
    const name = env(request)
    if (!state.environments.some(e => e.name === name)) {
      return problem(404, 'NOT_FOUND', `No environment "${name}"`)
    }
    if (state.forbidden.has(name)) return problem(403, 'FORBIDDEN', 'You have no role here')
    return undefined
  }
  const etag = (name: string) => `"v${(state.audit[name] ?? []).length}"`

  service
    .on('GET', '/me', {
      user: { id: 'alice', name: 'Alice' },
      roles: { staging: 'admin', production: 'editor' },
    })
    .on('GET', '/environments', () => ({ environments: state.environments }))
    .on('GET', '/environments/{env}/flags', request => {
      const refused = guard(request)
      if (refused) return refused
      const name = env(request)
      return reply(
        { environment: name, flags: state.flags[name] ?? {}, segments: state.segments[name] ?? {} },
        { headers: { etag: etag(name) } },
      )
    })
    .on('GET', '/environments/{env}/flags/{key}', request => {
      const refused = guard(request)
      if (refused) return refused
      const flag = state.flags[env(request)]?.[request.params.key ?? '']
      if (!flag) return problem(404, 'NOT_FOUND', `No flag "${request.params.key}"`)
      return reply(flag, { headers: { etag: etag(env(request)) } })
    })
    .on('GET', '/environments/{env}/audit', request => {
      const refused = guard(request)
      if (refused) return refused
      const limit = Math.min(Math.max(Number(request.query.get('limit') ?? 50) || 50, 1), 500)
      const before = request.query.has('before') ? Number(request.query.get('before')) : Infinity
      const matching = [...(state.audit[env(request)] ?? [])].reverse().filter(e => e.seq < before)
      const entries = matching.slice(0, limit)
      return { entries, next: matching.length > limit ? (entries.at(-1)?.seq ?? null) : null }
    })
    .on('GET', '/environments/{env}/approvals', request => {
      const refused = guard(request)
      if (refused) return refused
      return { approvals: (state.approvals[env(request)] ?? []).filter(a => a.state === 'pending') }
    })
  return state
}
