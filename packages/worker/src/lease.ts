// The lease that keeps two worker processes off one (connection, resource).
//
// Two providers. `storeLease` uses `store.lease`, when the store has it: the store measures the
// expiry with its own clock. `deliveryLease` is the fallback for a store with no `lease`: it
// builds windows from `claimDelivery`. See the README for the exact guarantee of each.
import type { Store } from '@biscuit-ts/core'
import { isFunction } from '@sindresorhus/is'

export interface Lease {
  /**
   * Epoch milliseconds. The holder must start no pull and no write at or after this time.
   * `Infinity` for a lease with no clock (an advisory lock).
   */
  readonly expiresAt: number
  /**
   * Optional: asks the lock for more time. `false` when the lease is lost: the holder must write
   * nothing more. The worker calls it before it writes each page.
   */
  renew?(): Promise<boolean>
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

export interface StoreLeaseOptions {
  /** The time to live of a lease. Each renew sets it again. Default 60000. */
  readonly ttlMs?: number
  /**
   * While a turn runs, the lease is renewed this often by a timer, so a slow pull keeps it.
   * `0` turns the timer off. Default: a third of `ttlMs`.
   */
  readonly renewEveryMs?: number
  /** Measures time that passed in this process only. It is never compared with another clock. */
  readonly now?: () => Date
}

/** The prefix of the worker keys in `store.lease`. */
export const STORE_LEASE_PREFIX = 'biscuit.worker:'

/**
 * A lease on top of `store.lease`. The store decides who holds a key, with its own clock (the
 * database clock in the Postgres store). The clocks of the workers are not compared.
 */
export function storeLease(
  store: { lease: NonNullable<Store['lease']> },
  options: StoreLeaseOptions = {},
): LeaseProvider {
  const ttlMs = Math.max(1000, options.ttlMs ?? 60_000)
  const renewEveryMs = Math.max(0, options.renewEveryMs ?? ttlMs / 3)
  const now = options.now ?? (() => new Date())

  return {
    async acquire(key) {
      // The local expiry counts from before the call, so it is never later than the real one.
      let since = now().getTime()
      const held = await store.lease(`${STORE_LEASE_PREFIX}${key}`, ttlMs)
      if (!held) return undefined
      let lost = false
      let pending: Promise<boolean> | undefined

      const renew = (): Promise<boolean> => {
        if (lost) return Promise.resolve(false)
        pending ??= (async () => {
          const asked = now().getTime()
          try {
            if (await held.renew(ttlMs)) since = asked
            else lost = true
          } catch {
            // The store gave no answer. The old expiry still counts; the next renew asks again.
          } finally {
            pending = undefined
          }
          return !lost && now().getTime() < since + ttlMs
        })()
        return pending
      }

      const timer =
        renewEveryMs > 0
          ? setInterval(() => void renew().catch(() => false), renewEveryMs)
          : undefined
      timer?.unref?.()

      return {
        get expiresAt() {
          return lost ? 0 : since + ttlMs
        },
        renew,
        async release() {
          if (timer) clearInterval(timer)
          await pending?.catch(() => false)
          lost = true
          await held.release().catch(() => undefined)
        },
      }
    },
  }
}
