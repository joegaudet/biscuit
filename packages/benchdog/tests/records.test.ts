import { describe, expect, it } from 'vitest'
import {
  approvalToRecord,
  auditEntryToRecord,
  createBenchdog,
  entryChanges,
  environmentToRecord,
  flagReferences,
  flagSetToRecords,
  flagToRecord,
  segmentToRecord,
} from '../src/index.js'
import { DASHBOARD_URL, VECTOR_ENTRIES, entry, world } from './fake-benchdog.js'

describe('mapping', () => {
  it('maps a flag to a record of its environment', () => {
    const record = flagToRecord(
      'staging',
      { key: 'new-checkout', enabled: true, owner: 'team-pay', tags: ['client'] },
      { dashboardUrl: DASHBOARD_URL, updatedAt: '2026-12-03T10:00:00.000Z' },
    )
    expect(record).toEqual({
      connector: 'benchdog',
      type: 'flag',
      id: 'staging/new-checkout',
      data: {
        environment: 'staging',
        key: 'new-checkout',
        enabled: true,
        owner: 'team-pay',
        tags: ['client'],
      },
      title: 'new-checkout',
      text: 'Flag new-checkout in staging. enabled. owner team-pay. tags client',
      scope: 'staging',
      url: `${DASHBOARD_URL}/#/flags/new-checkout`,
      updatedAt: '2026-12-03T10:00:00.000Z',
    })
    expect(record.shared).toBeUndefined()
  })

  it('has no URL with no dashboard URL', () => {
    expect(flagToRecord('staging', { key: 'a' }).url).toBeUndefined()
  })

  it('maps each flag and segment of a flag set', () => {
    const state = world()
    const records = flagSetToRecords('production', {
      flags: state.flags.production,
      segments: state.segments.production,
    })
    expect(records.map(record => `${record.type}:${record.id}`)).toEqual([
      'flag:production/new-checkout',
      'segment:production/staff',
    ])
    expect(records[1]).toMatchObject({ scope: 'production', title: 'staff' })
  })

  it('maps a segment', () => {
    expect(segmentToRecord('production', 'staff', { attribute: 'plan' })).toMatchObject({
      id: 'production/staff',
      data: { environment: 'production', name: 'staff', expression: { attribute: 'plan' } },
      scope: 'production',
    })
  })

  it('maps an audit entry of the spec vectors', () => {
    expect(auditEntryToRecord(VECTOR_ENTRIES[0]!)).toMatchObject({
      type: 'audit_entry',
      id: 'production/1',
      title: 'flag.create new-checkout',
      text: 'Joe: flag.create new-checkout in production. Reason: Add the flag',
      scope: 'production',
      updatedAt: '2026-12-01T12:00:00.000Z',
      data: VECTOR_ENTRIES[0],
    })
  })

  it('maps an approval in the shape of the code and of the OpenAPI document', () => {
    const fromCode = approvalToRecord({ ...world().approvals.production![0]! })
    expect(fromCode).toMatchObject({
      type: 'approval',
      id: '3f0e8a52-6f1d-4c8e-9a51-0d6f6f1b2c11',
      title: 'putFlag new-checkout',
      scope: 'production',
      updatedAt: '2026-12-05T08:00:00.000Z',
    })
    expect(fromCode.text).toContain(
      'user:7 asks for putFlag new-checkout in production (pending). Reason: Ramp to 50%',
    )
    const fromSpec = approvalToRecord({
      id: 'a-2',
      environment: 'production',
      state: 'pending',
      requestedBy: 'alice',
      change: { operation: 'deleteFlag', key: 'old-banner' },
    })
    expect(fromSpec.title).toBe('deleteFlag old-banner')
  })

  it('maps an environment', () => {
    expect(
      environmentToRecord({ name: 'production', protected: true, promotesTo: null }),
    ).toMatchObject({
      type: 'environment',
      id: 'production',
      scope: 'production',
      text: 'Environment production (protected: a change needs an approval)',
    })
  })
})

describe('entryChanges', () => {
  it('upserts the flag of `after`, with the key of the entry and the time of the entry', () => {
    // Vector 2 has no `key` in `after`.
    const [change] = entryChanges(VECTOR_ENTRIES[1])
    expect(change).toMatchObject({
      op: 'upsert',
      record: {
        type: 'flag',
        id: 'production/new-checkout',
        updatedAt: '2026-12-02T09:30:00.000Z',
        data: { key: 'new-checkout', gates: { percentageOfActors: 33.333, percentageOfTime: 0.5 } },
      },
    })
  })

  it('deletes for flag.delete, and for an approved delete', () => {
    const target = { connector: 'benchdog', type: 'flag', id: 'production/old' }
    expect(
      entryChanges(
        entry('production', 6, { flag: 'old', action: 'flag.delete', before: { key: 'old' } }),
      ),
    ).toEqual([{ op: 'delete', ref: target }])
    expect(
      entryChanges(
        entry('production', 7, { flag: 'old', action: 'approval.approve', before: { key: 'old' } }),
      ),
    ).toEqual([{ op: 'delete', ref: target }])
  })

  it('reads the flag again when the entry holds no state', () => {
    expect(entryChanges(entry('production', 8, { flag: 'x', action: 'rollout.halted' }))).toEqual([
      { op: 'refetch', ref: { connector: 'benchdog', type: 'flag', id: 'production/x' } },
    ])
  })

  it('upserts and deletes a segment', () => {
    expect(
      entryChanges(
        entry('staging', 3, {
          segment: 'staff',
          action: 'segment.update',
          after: { expression: { a: 1 } },
        }),
      ),
    ).toMatchObject([{ op: 'upsert', record: { type: 'segment', id: 'staging/staff' } }])
    expect(
      entryChanges(
        entry('staging', 4, {
          segment: 'staff',
          action: 'segment.delete',
          before: { expression: { a: 1 } },
        }),
      ),
    ).toEqual([
      { op: 'delete', ref: { connector: 'benchdog', type: 'segment', id: 'staging/staff' } },
    ])
  })

  it('gives nothing for a value that is not an entry', () => {
    expect(entryChanges({ hello: 'world' })).toEqual([])
    expect(entryChanges(entry('staging', 5, { action: 'approval.request' }))).toEqual([])
  })
})

describe('references', () => {
  const [reference] = flagReferences(
    [`${DASHBOARD_URL}/`, 'https://other.invalid/flags-ui'],
    'production',
  )
  const find = (text: string) =>
    [...text.matchAll(reference!.pattern)].map(match => reference!.resolve(match)?.id)

  it('finds the flag pages of the configured dashboards only', () => {
    expect(
      find(
        `Kill ${DASHBOARD_URL}/#/flags/new-checkout, then https://other.invalid/flags-ui/#/flags/a.b:c.`,
      ),
    ).toEqual(['production/new-checkout', 'production/a.b:c'])
    expect(find('https://evil.invalid/benchdog/#/flags/new-checkout')).toEqual([])
    expect(find(`${DASHBOARD_URL}/#/segments`)).toEqual([])
  })

  it('decodes a key, and refuses a key that is not a flag key', () => {
    expect(find(`${DASHBOARD_URL}/#/flags/team%3Acheckout`)).toEqual(['production/team:checkout'])
    expect(find(`${DASHBOARD_URL}/#/flags/a%2Fb`)).toEqual([undefined])
  })

  it('is off in the default connector and on with dashboard URLs', () => {
    expect(createBenchdog().references).toBeUndefined()
    expect(createBenchdog({ dashboardUrls: [DASHBOARD_URL] }).references).toHaveLength(1)
  })
})
