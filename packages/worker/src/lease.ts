// The lease that keeps two worker processes off one (connection, resource).
//
// The `Store` contract has no lock. The default lease builds one from `claimDelivery`, the one
// atomic "first caller wins" method of the contract. See the README for the exact guarantee.
import type { Store } from '@biscuit-ts/core'
import { isFunction } from '@sindresorhus/is'

export interface Lease {
  /**
   * Epoch milliseconds. The holder must start no pull and no write at or after this time.
   * `Infinity` for a lease with no clock (an advisory lock).
   */
  readonly expiresAt: number
  /** Gives the lease back. Safe to call after the expiry. Must not throw for a lost lease. */
  release(): Promise<void>
}

export interface LeaseProvider {
  /** Returns a lease, or `undefined` when another holder has the key (or may still have it). */
  acquire(key: string): Promise<Lease | undefined>
}

export interface DeliveryLeaseOptions {
  /** The length of one lease window. Default 60000. */
  readonly leaseMs?: number
  /**
   * The holder stops this long before the end of its window. It covers the clock difference
   * between two workers plus the time of one apply and one cursor write. Default 10000.
   */
  readonly marginMs?: number
  /** With less usable time than this left, `acquire` also takes the next window. Default 5000. */
  readonly minUsableMs?: number
  readonly now?: () => Date
}

/** The `connector` value of the lease rows in the delivery table. No connector has this id. */
export const LEASE_NAMESPACE = 'biscuit.worker-lease'

function offsetOf(key: string, leaseMs: number): number {
  let hash = 0
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0
  }
  return hash % leaseMs
}

/**
 * A lease on top of `store.claimDelivery`. Time is cut in windows of `leaseMs`. The id of a
 * claim is `<key>@<window number>`, so one worker at most gets each window of each key.
 */
export function deliveryLease(
  store: Pick<Store, 'claimDelivery' | 'releaseDelivery'>,
  options: DeliveryLeaseOptions = {},
): LeaseProvider {
  const leaseMs = Math.max(1000, options.leaseMs ?? 60_000)
  const marginMs = Math.min(Math.max(0, options.marginMs ?? 10_000), leaseMs / 2)
  const minUsableMs = Math.min(Math.max(0, options.minUsableMs ?? 5000), leaseMs - marginMs)
  const now = options.now ?? (() => new Date())

  return {
    async acquire(key) {
      // Each key has its own window edges, so the keys do not all change hands at one instant.
      const offset = offsetOf(key, leaseMs)
      const time = now().getTime()
      const window = Math.floor((time - offset) / leaseMs)
      const endOf = (index: number): number => (index + 1) * leaseMs + offset - marginMs
      const idOf = (index: number): string => `${key}@${index}`
      const held: string[] = []

      const release = async (): Promise<void> => {
        if (!isFunction(store.releaseDelivery)) return
        for (const id of held.splice(0)) {
          await store.releaseDelivery(LEASE_NAMESPACE, id).catch(() => undefined)
        }
      }

      if (!(await store.claimDelivery(LEASE_NAMESPACE, idOf(window)))) return undefined
      held.push(idOf(window))
      let expiresAt = endOf(window)
      if (expiresAt - time < minUsableMs) {
        // Too close to the edge to be of use: hold the next window too.
        if (!(await store.claimDelivery(LEASE_NAMESPACE, idOf(window + 1)))) {
          await release()
          return undefined
        }
        held.push(idOf(window + 1))
        expiresAt = endOf(window + 1)
      }
      return { expiresAt, release }
    },
  }
}
