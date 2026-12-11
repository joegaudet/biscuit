// Time zone math on the zone data of the platform (`Intl`). No zone table is in this package.
//
// A "wall time" is a local time as a number: the epoch milliseconds of the same clock reading
// in UTC. 09:00 on 9 March 2026 in each zone is `Date.UTC(2026, 2, 9, 9)`.

export class ICalError extends Error {
  override name = 'ICalError'
}

export const DAY = 86_400_000

const formats = new Map<string, Intl.DateTimeFormat>()

function formatOf(zone: string): Intl.DateTimeFormat {
  let format = formats.get(zone)
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    } catch {
      throw new ICalError(`The platform does not know the time zone "${zone}".`)
    }
    formats.set(zone, format)
  }
  return format
}

/** `true` when the platform knows the zone name. */
export function isZone(zone: string): boolean {
  try {
    formatOf(zone)
    return true
  } catch {
    return false
  }
}

/** The offset of a zone from UTC at an instant, in milliseconds. East is positive. */
export function offsetAt(zone: string, instant: number): number {
  const part: Record<string, number> = {}
  for (const { type, value } of formatOf(zone).formatToParts(instant)) part[type] = Number(value)
  const wall = Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second)
  return wall - Math.floor(instant / 1000) * 1000
}

/** The wall time of an instant in a zone. */
export const toWall = (zone: string, instant: number): number => instant + offsetAt(zone, instant)

/**
 * The instant of a wall time in a zone, by the rules of RFC 5545, section 3.3.5:
 * - A wall time that does not exist (the clocks go forward) uses the offset before the change.
 *   Thus 02:30 becomes 03:30 when 02:00 goes to 03:00.
 * - A wall time that exists twice (the clocks go back) is the first one.
 */
export function toInstant(zone: string, wall: number): number {
  // One day before and one day after are on the two sides of a change that is near.
  const before = offsetAt(zone, wall - DAY)
  const after = offsetAt(zone, wall + DAY)
  const fits = [before, after].filter(offset => offsetAt(zone, wall - offset) === offset)
  return wall - (fits[0] ?? before)
}

// ───────────────────────────── text forms ─────────────────────────────

/** `2026-03-09T09:00:00` of a wall time. */
export const wallText = (wall: number): string => new Date(wall).toISOString().slice(0, 19)

/** `2026-03-09` of a wall time. */
export const dateText = (wall: number): string => new Date(wall).toISOString().slice(0, 10)

/** `2026-03-09T16:00:00Z` of an instant. */
export const instantText = (instant: number): string => `${wallText(instant)}Z`

/** An instant in a zone, with the offset: `2026-03-09T09:00:00-07:00`. `Z` for no offset. */
export function zonedText(zone: string, instant: number): string {
  const offset = offsetAt(zone, instant)
  if (offset === 0) return instantText(instant)
  const minutes = Math.abs(offset) / 60_000
  const two = (value: number): string => String(Math.floor(value)).padStart(2, '0')
  return `${wallText(instant + offset)}${offset < 0 ? '-' : '+'}${two(minutes / 60)}:${two(minutes % 60)}`
}

/** The three forms of a time of an event. See `CalendarEvent` of `@biscuit-ts/core`. */
export type TimeForm = 'date' | 'floating' | 'time'

export function formOf(text: string): TimeForm {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'date'
  return /(Z|[+-]\d{2}:\d{2})$/.test(text) ? 'time' : 'floating'
}

/** The number of a time text: an instant for a `time`, a wall time for the two other forms. */
export function numberOf(text: string): number {
  const value = Date.parse(formOf(text) === 'floating' ? `${text}Z` : text)
  if (Number.isNaN(value)) throw new ICalError(`"${text}" is not a time.`)
  return value
}
