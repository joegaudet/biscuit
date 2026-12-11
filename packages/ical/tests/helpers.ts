import { expandEvents, parseICalendar } from '../src/index.js'

/** A calendar text with CRLF line ends. */
export const calendar = (...lines: string[]): string =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...lines, 'END:VCALENDAR', ''].join(
    '\r\n',
  )

export const vevent = (...lines: string[]): string[] => [
  'BEGIN:VEVENT',
  'UID:e1@example.test',
  'DTSTAMP:20260101T000000Z',
  ...lines,
  'END:VEVENT',
]

export const NEW_YORK = 'America/New_York'
export const LOS_ANGELES = 'America/Los_Angeles'

/** One series: a local start in a zone, a rule, and more lines. */
export const series = (
  start: string,
  rule: string | undefined,
  more: string[] = [],
  zone = NEW_YORK,
): string =>
  calendar(
    ...vevent(
      `DTSTART;TZID=${zone}:${start}`,
      ...(rule === undefined ? [] : [`RRULE:${rule}`]),
      ...more,
    ),
  )

/** The start of each occurrence of a calendar text in a range, in a zone. */
export const starts = (text: string, start: string, end: string, timeZone = NEW_YORK): string[] =>
  expandEvents(parseICalendar(text), { start, end, timeZone }).map(occurrence => occurrence.start)

/** The same, with only the date of each start. */
export const days = (text: string, start: string, end: string, timeZone = NEW_YORK): string[] =>
  starts(text, start, end, timeZone).map(value => value.slice(0, 10))
