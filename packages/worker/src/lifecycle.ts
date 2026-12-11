// The lifecycle of a connection as a Switchyard machine.
//
// This file has no Node import, so the Ember sync status panel can import the same machine from
// `@biscuit-ts/worker/lifecycle`.
//
//   connecting ──connected──────────────► backfill ──backfillDone──► live
//        └───────connectedWithoutSync────────────────────────────────► live
//   live ──resync──► backfill          backfill | live ──degrade──► degraded
//   degraded ──recover──► live         degraded ──resume──► backfill
//   connecting | backfill | live | degraded ──expire──► needs-reauth ──reauthorize──► live
//   each state but `removed` ──remove──► removed (final)
import type { ConnectionStatus } from '@biscuit-ts/core'
import { Machine, State, transition } from '@switchyard-ts/core'

/** The states of a connection. Each `value` is a `ConnectionStatus` of the core contract. */
export class ConnectionState extends State {
  declare private readonly brand: never
  /** The grant is not complete yet. The worker does not sync it. */
  static Connecting = ConnectionState.of('connecting')
  /** At least one sync resource has not read its full history yet. */
  static Backfill = ConnectionState.of('backfill')
  /** Each resource is in its poll phase, and the last runs worked. */
  static Live = ConnectionState.of('live')
  /** A resource failed several times in a row. The worker still retries it. */
  static Degraded = ConnectionState.of('degraded')
  /** The service refused the grant. A person must connect again. */
  static NeedsReauth = ConnectionState.of('needs-reauth')
  /** Final. */
  static Removed = ConnectionState.of('removed')
}

const S = ConnectionState
const NOT_REMOVED = [S.Connecting, S.Backfill, S.Live, S.Degraded, S.NeedsReauth]

/**
 * The lifecycle machine. It holds no data and has no side effect: `advance` in the worker
 * writes the status that a transition reaches. `strict`: an event that the current state does
 * not handle throws.
 */
export class ConnectionLifecycle extends Machine<ConnectionState> {
  static override strict = true
  static override states = ConnectionState

  /** The grant is complete and the connector has sync resources. */
  @transition({ from: S.Connecting, to: S.Backfill })
  connected(): void {}

  /** The grant is complete and the connector has nothing to sync. */
  @transition({ from: S.Connecting, to: S.Live })
  connectedWithoutSync(): void {}

  /** Each resource finished its backfill. */
  @transition({ from: S.Backfill, to: S.Live })
  backfillDone(): void {}

  /** A resource must read its history (again): a new resource of the connector, or a reset. */
  @transition({ from: S.Live, to: S.Backfill })
  resync(): void {}

  /** A resource failed too many times in a row. */
  @transition({ from: [S.Backfill, S.Live], to: S.Degraded })
  degrade(): void {}

  /** A run worked again and no backfill is open. */
  @transition({ from: S.Degraded, to: S.Live })
  recover(): void {}

  /** A run worked again and a backfill is still open. */
  @transition({ from: S.Degraded, to: S.Backfill })
  resume(): void {}

  /** The service refused the grant. */
  @transition({ from: [S.Connecting, S.Backfill, S.Live, S.Degraded], to: S.NeedsReauth })
  expire(): void {}

  /** A person connected again, or a token refresh worked. */
  @transition({ from: S.NeedsReauth, to: S.Live })
  reauthorize(): void {}

  @transition({ from: NOT_REMOVED, to: S.Removed })
  remove(): void {}
}

export const LIFECYCLE_EVENTS = [
  'connected',
  'connectedWithoutSync',
  'backfillDone',
  'resync',
  'degrade',
  'recover',
  'resume',
  'expire',
  'reauthorize',
  'remove',
] as const

export type LifecycleEvent = (typeof LIFECYCLE_EVENTS)[number]

/** A machine in the state of a stored status. It runs no action to get there. */
export function lifecycleAt(status: ConnectionStatus): ConnectionLifecycle {
  return new ConnectionLifecycle().restore({ configuration: [status] })
}

/** The status after `event`, or `undefined` when `status` does not handle the event. */
export function nextStatus(
  status: ConnectionStatus,
  event: LifecycleEvent,
): ConnectionStatus | undefined {
  const machine = lifecycleAt(status)
  if (!machine.can[event]) return undefined
  machine[event]()
  return machine.state.value as ConnectionStatus
}

/**
 * The status of a new connection: the machine starts in `connecting` and takes one step.
 * Core stores the same value when it creates a connection.
 */
export function initialStatus(hasSyncResources: boolean): ConnectionStatus {
  const machine = new ConnectionLifecycle()
  if (hasSyncResources) machine.connected()
  else machine.connectedWithoutSync()
  return machine.state.value as ConnectionStatus
}
