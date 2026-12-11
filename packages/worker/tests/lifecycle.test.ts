import { describe, expect, it } from 'vitest'
import type { ConnectionStatus } from '@biscuit-ts/core'
import {
  ConnectionLifecycle,
  ConnectionState,
  initialStatus,
  LIFECYCLE_EVENTS,
  lifecycleAt,
  nextStatus,
} from '../src/index.js'
import type { LifecycleEvent } from '../src/index.js'

const STATUSES: ConnectionStatus[] = [
  'connecting',
  'backfill',
  'live',
  'degraded',
  'needs-reauth',
  'removed',
]

// The whole table. A pair that is not here is illegal.
const LEGAL: Record<ConnectionStatus, Partial<Record<LifecycleEvent, ConnectionStatus>>> = {
  connecting: {
    connected: 'backfill',
    connectedWithoutSync: 'live',
    expire: 'needs-reauth',
    remove: 'removed',
  },
  backfill: {
    backfillDone: 'live',
    degrade: 'degraded',
    expire: 'needs-reauth',
    remove: 'removed',
  },
  live: { resync: 'backfill', degrade: 'degraded', expire: 'needs-reauth', remove: 'removed' },
  degraded: { recover: 'live', resume: 'backfill', expire: 'needs-reauth', remove: 'removed' },
  'needs-reauth': { reauthorize: 'live', remove: 'removed' },
  removed: {},
}

describe('ConnectionLifecycle', () => {
  it('has one state for each status of the core contract', () => {
    expect((ConnectionState.values as ConnectionState[]).map(state => state.value)).toEqual(
      STATUSES,
    )
  })

  it('starts in connecting', () => {
    expect(new ConnectionLifecycle().state).toBe(ConnectionState.Connecting)
  })

  for (const status of STATUSES) {
    for (const event of LIFECYCLE_EVENTS) {
      const to = LEGAL[status][event]
      it(`${status} + ${event} → ${to ?? 'illegal'}`, () => {
        expect(nextStatus(status, event)).toBe(to)
        const machine = lifecycleAt(status)
        expect(machine.can[event]).toBe(to !== undefined)
        if (to === undefined) {
          expect(() => machine[event]()).toThrow()
          expect(machine.state.value).toBe(status)
        } else {
          machine[event]()
          expect(machine.state.value).toBe(to)
        }
      })
    }
  }

  it('walks the path of the plan', () => {
    const machine = new ConnectionLifecycle()
    machine.connected()
    machine.backfillDone()
    machine.degrade()
    machine.recover()
    machine.expire()
    machine.reauthorize()
    machine.remove()
    expect(machine.state).toBe(ConnectionState.Removed)
    expect(() => machine.reauthorize()).toThrow()
  })

  it('gives the status that core stores for a new connection', () => {
    expect(initialStatus(true)).toBe('backfill')
    expect(initialStatus(false)).toBe('live')
  })

  it('exports a config that a panel can draw', () => {
    const config = ConnectionLifecycle.toConfig()
    expect(Object.keys(config.states ?? {})).toEqual(STATUSES)
  })
})
