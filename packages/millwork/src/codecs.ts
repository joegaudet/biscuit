// The Millwork codecs of the shared types.
import { isString } from '@sindresorhus/is'
import { defineCodec, parseRfc3339, type Codec } from '@millwork-ts/core'
import type { EventStatus, EventTransparency, WorkItem } from '@biscuit-ts/core'

/**
 * The `Date` that the `biscuit:datetime` codec gives. It is frozen, and each setter throws, so
 * a value of the store cannot change in place.
 */
export class BiscuitDate extends Date {}
for (const name of Object.getOwnPropertyNames(Date.prototype)) {
  if (!name.startsWith('set')) continue
  Object.defineProperty(BiscuitDate.prototype, name, {
    configurable: true,
    writable: true,
    value(): never {
      throw new TypeError(`A date of a Biscuit record is immutable: ${name} is not allowed.`)
    },
  })
}

/**
 * RFC 3339 text (`2026-11-01T10:00:00.000Z`) to a frozen `Date` and back. Millwork core has no
 * date type, and this codec needs no date library. To get Temporal, luxon, date-fns or dayjs
 * values, give the `datetime` codec of that Millwork package to `sharedSchemas`.
 */
export const datetime: Codec<string, Date> = defineCodec<string, Date>({
  name: 'biscuit:datetime',
  parse: raw => new BiscuitDate(parseRfc3339(raw).epochMilliseconds),
  format: value => value.toISOString(),
  isValue: (input): input is Date => input instanceof Date && !Number.isNaN(input.getTime()),
  equals: (a, b) => a.getTime() === b.getTime(),
  key: value => value.getTime(),
})

/**
 * A codec for a closed list of texts. A text that is not in the list hydrates to `undefined`,
 * with a report to `onInvalid` of Millwork.
 */
export function enumCodec<const T extends string>(
  name: string,
  values: readonly T[],
): Codec<string, T> {
  const isValue = (input: unknown): input is T =>
    isString(input) && (values as readonly string[]).includes(input)
  const check = (input: unknown): T => {
    if (isValue(input)) return input
    throw new TypeError(`not one of ${values.join(', ')}`)
  }
  return defineCodec<string, T>({ name, parse: check, format: check, isValue })
}

/** Each state of a work item. */
export const WORK_ITEM_STATES = ['open', 'in-progress', 'done', 'cancelled'] as const

/** The codec of `state` of a work item. */
export const workItemState: Codec<string, WorkItem['state']> = enumCodec(
  'biscuit:work-item-state',
  WORK_ITEM_STATES,
)

/** Each status of an event. */
export const EVENT_STATUSES = ['confirmed', 'tentative', 'cancelled'] as const

/** The codec of `status` of an event. */
export const eventStatus: Codec<string, EventStatus> = enumCodec(
  'biscuit:event-status',
  EVENT_STATUSES,
)

/** `busy`: the event takes the time of its calendar. `free`: it does not. */
export const EVENT_TRANSPARENCIES = ['busy', 'free'] as const

/** The codec of `transparency` of an event. */
export const eventTransparency: Codec<string, EventTransparency> = enumCodec(
  'biscuit:event-transparency',
  EVENT_TRANSPARENCIES,
)
