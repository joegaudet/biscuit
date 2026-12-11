// Events to occurrences in a time range (FR-A1 of the calendar plan).
import type { CalendarEvent } from '@biscuit-ts/core'
import { parseRule, ruleTimes } from './rrule.js'
import {
  DAY,
  ICalError,
  dateText,
  formOf,
  instantText,
  isZone,
  numberOf,
  toInstant,
  toWall,
  wallText,
  zonedText,
} from './zone.js'

export interface ExpandRange {
  /** The start of the range: an RFC 3339 time with `Z` or an offset. */
  readonly start: string
  /** The end of the range. It is exclusive. */
  readonly end: string
  /**
   * The IANA zone of the caller. Default `UTC`. Each occurrence is given in it. An all-day
   * event and a floating time are the day and the wall time of this zone.
   */
  readonly timeZone?: string
}

export interface Occurrence {
  /** The event of the occurrence: the main event of a series, or the changed instance. */
  readonly event: CalendarEvent
  /**
   * The start in the zone of the caller, with the offset: `2026-03-09T09:00:00-07:00`. A date
   * for an all-day event.
   */
  readonly start: string
  /** The end, in the form of `start`. It is exclusive. */
  readonly end: string
  /** The start of the occurrence in the rule of its series, in the form of `event.start`. */
  readonly occurrenceId: string
}

/**
 * Gives each occurrence that overlaps the range one time, in the order of time.
 *
 * - A series gives its rule (`RRULE`), plus its added dates (`RDATE`), minus its exceptions
 *   (`EXDATE`). The start of the series is always an occurrence.
 * - An event with a `uid` and an `occurrenceId` is a changed instance (`RECURRENCE-ID`). It
 *   replaces the occurrence of the series with that `uid` that starts at `occurrenceId`.
 * - A series repeats in the wall time of `event.timeZone`. When the clocks change, an
 *   occurrence keeps its wall time. A wall time that does not exist moves after the change.
 * - A cancelled event stays in the result, with `status: 'cancelled'`.
 */
export function expandEvents(events: readonly CalendarEvent[], range: ExpandRange): Occurrence[] {
  const callerZone = range.timeZone ?? 'UTC'
  if (!isZone(callerZone))
    throw new ICalError(`The platform does not know the time zone "${callerZone}".`)
  if (formOf(range.start) !== 'time' || formOf(range.end) !== 'time')
    throw new ICalError('The start and the end of a range must be times with `Z` or an offset.')
  const from = numberOf(range.start)
  const to = numberOf(range.end)

  // An all-day event and a floating time have no zone: they are read in the zone of the caller.
  const zoneOf = (event: CalendarEvent): string =>
    formOf(event.start) === 'time' ? (event.timeZone ?? 'UTC') : callerZone
  /** The wall time of a time text of an event. A text of each form fits. */
  const wallOf = (zone: string, text: string): number =>
    formOf(text) === 'time' ? toWall(zone, numberOf(text)) : numberOf(text)

  const changed = new Map<string, CalendarEvent>()
  const changeKey = (uid: string, instant: number): string => `${instant} ${uid}`
  const isChange = (
    event: CalendarEvent,
  ): event is CalendarEvent & { uid: string; occurrenceId: string } =>
    event.uid !== undefined && event.occurrenceId !== undefined
  for (const event of events) {
    if (!isChange(event)) continue
    const zone = zoneOf(event)
    changed.set(changeKey(event.uid, toInstant(zone, wallOf(zone, event.occurrenceId))), event)
  }

  const found: { at: number; occurrence: Occurrence }[] = []
  const add = (
    event: CalendarEvent,
    zone: string,
    wall: number,
    length: number,
    id?: string,
  ): void => {
    const form = formOf(event.start)
    const start = toInstant(zone, wall)
    // A time with a zone has an exact length. The two other forms keep their wall length.
    const end = form === 'time' ? start + length : toInstant(zone, wall + length)
    if (start >= to || (end <= from && !(end === start && start >= from))) return
    const text = (instant: number, wallTime: number): string =>
      form === 'date' ? dateText(wallTime) : zonedText(callerZone, instant)
    found.push({
      at: start,
      occurrence: {
        event,
        start: text(start, wall),
        end: text(end, wall + length),
        occurrenceId:
          id ??
          (form === 'date'
            ? dateText(wall)
            : form === 'time'
              ? instantText(start)
              : wallText(wall)),
      },
    })
  }

  for (const event of events) {
    const zone = zoneOf(event)
    const startWall = wallOf(zone, event.start)
    const length =
      formOf(event.start) === 'time'
        ? numberOf(event.end) - numberOf(event.start)
        : wallOf(zone, event.end) - startWall
    if (isChange(event) || !event.recurrence) {
      add(event, zone, startWall, length, event.occurrenceId)
      continue
    }

    const { rule: ruleText, dates = [], exceptions = [] } = event.recurrence
    const walls = new Set([startWall, ...dates.map(date => wallOf(zone, date))])
    if (ruleText !== undefined) {
      const rule = parseRule(ruleText)
      // No occurrence after the range can overlap it. One day covers each zone offset.
      const limit = toWall(zone, to) + DAY
      // UNTIL is a UTC time, or a date or a local time for a series of that form.
      const until = rule.until === undefined ? undefined : untilOf(rule.until)
      let left = rule.count ?? Infinity
      let isFirst = true
      for (const wall of ruleTimes(rule, startWall, limit)) {
        // The start of the series is the first of COUNT, also when the rule does not give it.
        if (isFirst && wall !== startWall) left -= 1
        isFirst = false
        if (left <= 0 || wall > limit) break
        if (until !== undefined && (until.utc ? toInstant(zone, wall) : wall) > until.value) break
        left -= 1
        walls.add(wall)
      }
    }

    const skipped = new Set<number>()
    const skippedDays = new Set<string>()
    for (const exception of exceptions) {
      // A date on a series of times removes each occurrence that starts on that day.
      if (formOf(exception) === 'date' && formOf(event.start) !== 'date') skippedDays.add(exception)
      else skipped.add(toInstant(zone, wallOf(zone, exception)))
    }
    for (const wall of [...walls].sort((a, b) => a - b)) {
      const instant = toInstant(zone, wall)
      if (skipped.has(instant) || skippedDays.has(dateText(wall))) continue
      if (event.uid !== undefined && changed.has(changeKey(event.uid, instant))) continue
      add(event, zone, wall, length)
    }
  }
  return found.sort((a, b) => a.at - b.at).map(item => item.occurrence)
}

/** UNTIL of a rule: `19971224T000000Z`, `19971224T090000` or `19971224`. It is inclusive. */
function untilOf(raw: string): { value: number; utc: boolean } {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(raw)
  if (!match) throw new ICalError(`"${raw}" is not a value of UNTIL.`)
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(part => Number(part ?? 0))
  const value = Date.UTC(year!, month! - 1, day, hour, minute, second)
  // A date includes each time of that day.
  return match[4] === undefined
    ? { value: value + DAY - 1, utc: false }
    : { value, utc: match[7] === 'Z' }
}
