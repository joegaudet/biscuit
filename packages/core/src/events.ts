import type { CalendarEvent } from './types.js'

/** The time that an event takes, with nothing else of the event. */
export type BusyBlock = Pick<CalendarEvent, 'start' | 'end' | 'allDay' | 'timeZone'>

/**
 * The time that an event takes in its calendar, or `undefined` for an event that takes none: a
 * `free` event or a `cancelled` event. A page for people outside the calendar shows only this:
 * it has no title, no place and no people.
 */
export function busyBlock(event: CalendarEvent): BusyBlock | undefined {
  if (event.transparency === 'free' || event.status === 'cancelled') return undefined
  return {
    start: event.start,
    end: event.end,
    ...(event.allDay === undefined ? {} : { allDay: event.allDay }),
    ...(event.timeZone === undefined ? {} : { timeZone: event.timeZone }),
  }
}
