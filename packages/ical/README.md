# @biscuit-ts/ical

iCalendar (RFC 5545) events for Biscuit. It has three functions:

- `parseICalendar`: reads the `VEVENT` data of an iCalendar text as `CalendarEvent` records.
- `writeICalendar`: writes `CalendarEvent` records as an iCalendar text.
- `expandEvents`: gives each occurrence of each event in a time range, in a time zone.

`CalendarEvent` is the `event` shared type of `@biscuit-ts/core`. The package imports only that
type, so it runs with no Biscuit runtime. It has no dependency. The time zone data comes from
the platform (`Intl`): the package holds no zone table.

```ts
import { expandEvents, parseICalendar, writeICalendar } from '@biscuit-ts/ical'

const events = parseICalendar(text)
const occurrences = expandEvents(events, {
  start: '2026-03-01T00:00:00Z',
  end: '2026-04-01T00:00:00Z',
  timeZone: 'America/Los_Angeles',
})
// [{ event, start: '2026-03-02T09:00:00-08:00', end: '…', occurrenceId: '2026-03-02T17:00:00Z' }, …]

const out = writeICalendar(events)
```

Each function throws `ICalError` for input that it cannot read.

## Read

`parseICalendar(text)` returns one event for each `VEVENT`, in the order of the text.

| iCalendar                                        | `CalendarEvent`                                     |
| ------------------------------------------------ | --------------------------------------------------- |
| `UID`, `SUMMARY`, `DESCRIPTION`, `LOCATION`      | `uid`, `title`, `description`, `location`           |
| `DTSTART`, `DTEND` or `DURATION`                 | `start`, `end`, `allDay`, `timeZone`                |
| `RRULE`, `RDATE`, `EXDATE`                       | `recurrence.rule`, `.dates`, `.exceptions`          |
| `RECURRENCE-ID`                                  | `occurrenceId`                                      |
| `STATUS`, `TRANSP`                               | `status`, `transparency` (`busy` or `free`)         |
| `ORGANIZER`, `ATTENDEE`                          | `organizer`, `attendees` with `response` and `role` |
| `CONFERENCE`, or the property of Google or Teams | `meetingUrl`                                        |

The forms of a time:

- A time with `Z` becomes a UTC time, and `timeZone` is `UTC`.
- A time with a `TZID` becomes a UTC time, and `timeZone` is the IANA zone.
- A date (`VALUE=DATE`) stays a date, and `allDay` is `true`. The end is exclusive.
- A floating time stays a local time with no offset, and `timeZone` is absent.

The rules for a `TZID`:

1. A name that the platform knows is used as it is. The `VTIMEZONE` is ignored, because the
   data of the platform is newer.
2. A name with a prefix, such as `/mozilla.org/20050126_1/Europe/Berlin`, uses the IANA name at
   its end.
3. Another name, such as `Pacific Standard Time`, uses its `VTIMEZONE`. The reader finds an
   IANA zone with the same offsets in the year of the event, and `timeZone` is that zone.
4. When no IANA zone fits, the times use the offsets of the `VTIMEZONE`, and `timeZone` is
   absent. A series of such an event repeats in UTC.
5. A name with no `VTIMEZONE` that the platform does not know is an `ICalError`.

A local time that does not exist (the clocks go forward) uses the offset before the change:
02:30 becomes 03:30. A local time that exists twice (the clocks go back) is the first one.
These are the rules of RFC 5545, section 3.3.5.

The reader also does these things:

- It removes each line fold, and it reads the escapes of a text value and of a parameter
  (RFC 6868).
- It ignores the alarms of an event, and each component that is not a `VEVENT` or a
  `VTIMEZONE`.
- It gives `needs-action` for an attendee with no answer, and for a delegated invitation.

## Write

`writeICalendar(events, { prodId?, stamp? })` returns one `VCALENDAR` text with CRLF line ends.
It folds each line at 75 bytes, never inside a character. Each event needs a `uid`.

- A time of an event with a `timeZone` is written as a local time with that `TZID`.
- A time with no `timeZone`, or with `UTC`, is written with `Z`.
- `calendar`, `series` and the `person` of each party are refs of the mirror. They are not in
  the text.
- The writer makes no `VTIMEZONE`. Each `TZID` is an IANA name.

`parseICalendar(writeICalendar(events))` gives the same events, without the refs.

## Expand

`expandEvents(events, { start, end, timeZone })` returns each occurrence that overlaps the
range one time, in the order of time (FR-A1). `timeZone` is the zone of the caller. The default
is `UTC`.

- `start` and `end` of an occurrence are in the zone of the caller, with the offset. An all-day
  occurrence has dates.
- `occurrenceId` is the start of the occurrence in the rule, in the form of `event.start`.
- `event` is the main event of the series, or the changed instance.

The rules:

- A series gives its `RRULE`, plus its `RDATE` values, minus its `EXDATE` values. The start of
  the series is always an occurrence, and it is the first of `COUNT`.
- A series repeats in the wall time of `event.timeZone`. A 09:00 meeting stays at 09:00 when
  the clocks change.
- An event with a `uid` and an `occurrenceId` is a changed instance. It replaces the occurrence
  of the series with that `uid`. The old time is not in the result.
- An `EXDATE` can be a time in each zone, or a date. A date removes each occurrence that starts
  on that day.
- An all-day event and a floating time are the day and the wall time of the zone of the caller.
- An event with a time keeps its exact length. An all-day event keeps its count of days.
- A cancelled event stays in the result, with `status: 'cancelled'`. `busyBlock` of
  `@biscuit-ts/core` gives nothing for it.

The supported parts of a rule: `FREQ` (`DAILY`, `WEEKLY`, `MONTHLY`, `YEARLY`), `INTERVAL`,
`COUNT`, `UNTIL`, `WKST`, `BYMONTH`, `BYWEEKNO`, `BYYEARDAY`, `BYMONTHDAY`, `BYDAY` with a
number (`-1FR`), `BYHOUR`, `BYMINUTE`, `BYSECOND` and `BYSETPOS`.

## Limits

- `FREQ=HOURLY`, `MINUTELY` and `SECONDLY` are an `ICalError`.
- `RANGE=THISANDFUTURE` of a `RECURRENCE-ID` is ignored: the change applies to one occurrence.
- An `RDATE` period gives its start. Its own length is not used.
- The expander matches a changed instance to its series by `uid`. An event with no `uid` is
  never a changed instance of another event.
- vCard is not in this package yet.
- The zone data is the data of the platform. An old Node version can have old zone rules.

## Tests

The tests use the examples of RFC 5545, section 3.8.5.3, with the results that the RFC lists.
They also cover the daylight-saving changes of Los Angeles, London, Sydney and Lord Howe Island
(a change of 30 minutes), and each form of `EXDATE`, `RDATE` and `RECURRENCE-ID` (NFR-A2).
