import type { CalendarEvent } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { ICalError, expandEvents, parseICalendar } from '../src/index.js'
import { LOS_ANGELES, calendar, days, series, starts, vevent } from './helpers.js'

type Range = readonly [start: string, end: string]
const Y2026: Range = ['2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z']
const van = (start: string, rule: string | undefined, more: string[] = []) =>
  series(start, rule, more, LOS_ANGELES)
const expand = (text: string, timeZone = LOS_ANGELES, [start, end]: Range = Y2026) =>
  expandEvents(parseICalendar(text), { start, end, timeZone })

// Los Angeles in 2026: clocks go from 02:00 to 03:00 on 8 March, and from 02:00 to 01:00 on
// 1 November.
describe('daylight-saving changes', () => {
  it('keeps the wall time of a series when the clocks go forward', () => {
    const text = van('20260306T090000', 'FREQ=DAILY;COUNT=5', [
      'DTEND;TZID=America/Los_Angeles:20260306T100000',
    ])
    expect(starts(text, ...Y2026, LOS_ANGELES)).toEqual([
      '2026-03-06T09:00:00-08:00',
      '2026-03-07T09:00:00-08:00',
      '2026-03-08T09:00:00-07:00',
      '2026-03-09T09:00:00-07:00',
      '2026-03-10T09:00:00-07:00',
    ])
    // The same series for a caller in UTC: the time moves by one hour.
    expect(starts(text, ...Y2026, 'UTC')).toEqual([
      '2026-03-06T17:00:00Z',
      '2026-03-07T17:00:00Z',
      '2026-03-08T16:00:00Z',
      '2026-03-09T16:00:00Z',
      '2026-03-10T16:00:00Z',
    ])
    // The length stays one hour.
    expect(expand(text).map(occurrence => occurrence.end)[2]).toBe('2026-03-08T10:00:00-07:00')
  })

  it('keeps the wall time of a series when the clocks go back', () => {
    expect(starts(van('20261031T090000', 'FREQ=DAILY;COUNT=3'), ...Y2026, LOS_ANGELES)).toEqual([
      '2026-10-31T09:00:00-07:00',
      '2026-11-01T09:00:00-08:00',
      '2026-11-02T09:00:00-08:00',
    ])
  })

  it('moves an occurrence at a time that does not exist to after the change, one time', () => {
    expect(starts(van('20260307T023000', 'FREQ=DAILY;COUNT=3'), ...Y2026, LOS_ANGELES)).toEqual([
      '2026-03-07T02:30:00-08:00',
      '2026-03-08T03:30:00-07:00',
      '2026-03-09T02:30:00-07:00',
    ])
  })

  it('gives an occurrence at a time that exists twice one time, at the first one', () => {
    expect(starts(van('20261031T013000', 'FREQ=DAILY;COUNT=3'), ...Y2026, LOS_ANGELES)).toEqual([
      '2026-10-31T01:30:00-07:00',
      '2026-11-01T01:30:00-07:00',
      '2026-11-02T01:30:00-08:00',
    ])
  })

  it('does the same south of the equator, where the changes are in April and October', () => {
    const sydney = (start: string) =>
      starts(
        series(start, 'FREQ=DAILY;COUNT=3', [], 'Australia/Sydney'),
        ...Y2026,
        'Australia/Sydney',
      )
    // 5 April 2026: 03:00 goes back to 02:00, so 02:30 exists twice.
    expect(sydney('20260404T023000')).toEqual([
      '2026-04-04T02:30:00+11:00',
      '2026-04-05T02:30:00+11:00',
      '2026-04-06T02:30:00+10:00',
    ])
    // 4 October 2026: 02:00 goes to 03:00, so 02:30 does not exist.
    expect(sydney('20261003T023000')).toEqual([
      '2026-10-03T02:30:00+10:00',
      '2026-10-04T03:30:00+11:00',
      '2026-10-05T02:30:00+11:00',
    ])
  })

  it('handles a change of 30 minutes', () => {
    // Lord Howe Island: 02:00 goes to 02:30 on 4 October 2026.
    expect(
      starts(
        series('20261003T021500', 'FREQ=DAILY;COUNT=3', [], 'Australia/Lord_Howe'),
        ...Y2026,
        'Australia/Lord_Howe',
      ),
    ).toEqual([
      '2026-10-03T02:15:00+10:30',
      '2026-10-04T02:45:00+11:00',
      '2026-10-05T02:15:00+11:00',
    ])
  })

  it('handles a change at 01:00 UTC in London', () => {
    expect(
      starts(
        series('20260322T013000', 'FREQ=WEEKLY;COUNT=2', [], 'Europe/London'),
        ...Y2026,
        'Europe/London',
      ),
    ).toEqual(['2026-03-22T01:30:00Z', '2026-03-29T02:30:00+01:00'])
  })

  it('gives each occurrence in the zone that the caller asks for', () => {
    // Berlin changes on 29 March, three weeks after Los Angeles.
    expect(starts(van('20260307T090000', 'FREQ=DAILY;COUNT=2'), ...Y2026, 'Europe/Berlin')).toEqual(
      ['2026-03-07T18:00:00+01:00', '2026-03-08T17:00:00+01:00'],
    )
    expect(starts(van('20260307T180000', 'FREQ=DAILY;COUNT=2'), ...Y2026, 'Asia/Kolkata')).toEqual([
      '2026-03-08T07:30:00+05:30',
      '2026-03-09T06:30:00+05:30',
    ])
  })

  it('repeats a series with a UTC start in UTC, so its local time moves', () => {
    const text = calendar(...vevent('DTSTART:20260307T170000Z', 'RRULE:FREQ=DAILY;COUNT=2'))
    expect(starts(text, ...Y2026, LOS_ANGELES)).toEqual([
      '2026-03-07T09:00:00-08:00',
      '2026-03-08T10:00:00-07:00',
    ])
  })

  it('finds the last Sunday of a month on the day of the change', () => {
    expect(
      starts(
        series('20260125T013000', 'FREQ=MONTHLY;BYDAY=-1SU;COUNT=3', [], 'Europe/London'),
        ...Y2026,
        'Europe/London',
      ),
    ).toEqual(['2026-01-25T01:30:00Z', '2026-02-22T01:30:00Z', '2026-03-29T02:30:00+01:00'])
  })
})

describe('EXDATE, in each form', () => {
  const weekly = (...more: string[]) =>
    days(van('20260302T090000', 'FREQ=WEEKLY;COUNT=5', more), ...Y2026, LOS_ANGELES)
  const ALL = ['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23', '2026-03-30']
  const without = (...gone: string[]) => ALL.filter(day => !gone.includes(day))

  it('with no exception, each week is there', () => {
    expect(weekly()).toEqual(ALL)
  })

  it('a local time with a TZID', () => {
    expect(weekly('EXDATE;TZID=America/Los_Angeles:20260309T090000')).toEqual(without('2026-03-09'))
  })

  it('a UTC time on a series with a TZID', () => {
    expect(weekly('EXDATE:20260309T160000Z')).toEqual(without('2026-03-09'))
  })

  it('a local time in another zone', () => {
    expect(weekly('EXDATE;TZID=America/New_York:20260309T120000')).toEqual(without('2026-03-09'))
  })

  it('a date removes each occurrence that starts on that day', () => {
    expect(weekly('EXDATE;VALUE=DATE:20260316')).toEqual(without('2026-03-16'))
  })

  it('a list in one line, and more than one line', () => {
    expect(
      weekly(
        'EXDATE;TZID=America/Los_Angeles:20260309T090000,20260316T090000',
        'EXDATE:20260330T160000Z',
      ),
    ).toEqual(['2026-03-02', '2026-03-23'])
  })

  it('the start of the series', () => {
    expect(weekly('EXDATE;TZID=America/Los_Angeles:20260302T090000')).toEqual(without('2026-03-02'))
  })

  it('an exception at another time of the day removes nothing', () => {
    expect(weekly('EXDATE;TZID=America/Los_Angeles:20260309T100000')).toEqual(ALL)
  })

  it('an exception does not give back a place in COUNT', () => {
    expect(weekly('EXDATE:20260309T160000Z')).toHaveLength(4)
  })

  it('an exception at a time that does not exist removes the moved occurrence', () => {
    expect(
      starts(
        van('20260307T023000', 'FREQ=DAILY;COUNT=3', [
          'EXDATE;TZID=America/Los_Angeles:20260308T023000',
        ]),
        ...Y2026,
        LOS_ANGELES,
      ),
    ).toEqual(['2026-03-07T02:30:00-08:00', '2026-03-09T02:30:00-07:00'])
  })

  it('a date on an all-day series', () => {
    const text = calendar(
      ...vevent(
        'DTSTART;VALUE=DATE:20260302',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'EXDATE;VALUE=DATE:20260309',
      ),
    )
    expect(starts(text, ...Y2026, LOS_ANGELES)).toEqual(['2026-03-02', '2026-03-16'])
  })

  it('a floating time on a floating series', () => {
    const text = calendar(
      ...vevent('DTSTART:20260302T090000', 'RRULE:FREQ=WEEKLY;COUNT=3', 'EXDATE:20260309T090000'),
    )
    expect(days(text, ...Y2026, LOS_ANGELES)).toEqual(['2026-03-02', '2026-03-16'])
  })
})

describe('RDATE', () => {
  it('adds an occurrence to a rule', () => {
    expect(
      starts(
        van('20260302T090000', 'FREQ=WEEKLY;COUNT=2', [
          'RDATE;TZID=America/Los_Angeles:20260304T140000',
        ]),
        ...Y2026,
        LOS_ANGELES,
      ),
    ).toEqual([
      '2026-03-02T09:00:00-08:00',
      '2026-03-04T14:00:00-08:00',
      '2026-03-09T09:00:00-07:00',
    ])
  })

  it('a date that the rule also gives is one occurrence', () => {
    expect(
      days(
        van('20260302T090000', 'FREQ=WEEKLY;COUNT=2', ['RDATE:20260309T160000Z']),
        ...Y2026,
        LOS_ANGELES,
      ),
    ).toEqual(['2026-03-02', '2026-03-09'])
  })

  it('works with no rule, with a list, and with a period', () => {
    expect(
      days(
        van('20260302T090000', undefined, [
          'RDATE;TZID=America/Los_Angeles:20260310T090000,20260305T090000',
          'RDATE;VALUE=PERIOD:20260320T160000Z/PT1H',
        ]),
        ...Y2026,
        LOS_ANGELES,
      ),
    ).toEqual(['2026-03-02', '2026-03-05', '2026-03-10', '2026-03-20'])
  })

  it('EXDATE wins over RDATE', () => {
    expect(
      days(
        van('20260302T090000', undefined, ['RDATE:20260310T160000Z', 'EXDATE:20260310T160000Z']),
        ...Y2026,
        LOS_ANGELES,
      ),
    ).toEqual(['2026-03-02'])
  })

  it('an added date has the length of the event', () => {
    const [, added] = expand(
      van('20260302T090000', undefined, [
        'DTEND;TZID=America/Los_Angeles:20260302T093000',
        'RDATE;TZID=America/Los_Angeles:20260310T090000',
      ]),
    )
    expect(added).toMatchObject({
      start: '2026-03-10T09:00:00-07:00',
      end: '2026-03-10T09:30:00-07:00',
      occurrenceId: '2026-03-10T16:00:00Z',
    })
  })
})

describe('a changed instance (RECURRENCE-ID)', () => {
  const master = vevent(
    'DTSTART;TZID=America/Los_Angeles:20260302T090000',
    'DTEND;TZID=America/Los_Angeles:20260302T100000',
    'RRULE:FREQ=WEEKLY;COUNT=4',
    'SUMMARY:Standup',
  )
  const change = (...lines: string[]) => calendar(...master, ...vevent(...lines))
  const view = (text: string, range: Range = Y2026) =>
    expand(text, LOS_ANGELES, range).map(
      o => `${o.start.slice(5, 16)} ${o.event.title} ${o.event.status}`,
    )

  it('replaces the occurrence of the rule: each occurrence is there one time', () => {
    expect(
      view(
        change(
          'RECURRENCE-ID;TZID=America/Los_Angeles:20260309T090000',
          'DTSTART;TZID=America/Los_Angeles:20260310T140000',
          'DTEND;TZID=America/Los_Angeles:20260310T150000',
          'SUMMARY:Standup (moved)',
        ),
      ),
    ).toEqual([
      '03-02T09:00 Standup confirmed',
      '03-10T14:00 Standup (moved) confirmed',
      '03-16T09:00 Standup confirmed',
      '03-23T09:00 Standup confirmed',
    ])
  })

  it('gives the id of the occurrence, and the event that it comes from', () => {
    const found = expand(
      change(
        'RECURRENCE-ID:20260309T160000Z',
        'DTSTART:20260310T210000Z',
        'DTEND:20260310T220000Z',
        'SUMMARY:Standup (moved)',
      ),
    )
    expect(found.map(o => [o.occurrenceId, o.start, o.end])).toEqual([
      ['2026-03-02T17:00:00Z', '2026-03-02T09:00:00-08:00', '2026-03-02T10:00:00-08:00'],
      ['2026-03-09T16:00:00Z', '2026-03-10T14:00:00-07:00', '2026-03-10T15:00:00-07:00'],
      ['2026-03-16T16:00:00Z', '2026-03-16T09:00:00-07:00', '2026-03-16T10:00:00-07:00'],
      ['2026-03-23T16:00:00Z', '2026-03-23T09:00:00-07:00', '2026-03-23T10:00:00-07:00'],
    ])
    expect(found[0]!.event.recurrence?.rule).toBe('FREQ=WEEKLY;COUNT=4')
    expect(found[1]!.event.occurrenceId).toBe('2026-03-09T16:00:00Z')
  })

  it('an instance that moved out of the range is not in the result, and the old time is not too', () => {
    const text = change(
      'RECURRENCE-ID;TZID=America/Los_Angeles:20260309T090000',
      'DTSTART;TZID=America/Los_Angeles:20260410T090000',
      'SUMMARY:Standup (moved)',
    )
    expect(view(text, ['2026-03-01T00:00:00Z', '2026-03-31T00:00:00Z'])).toEqual([
      '03-02T09:00 Standup confirmed',
      '03-16T09:00 Standup confirmed',
      '03-23T09:00 Standup confirmed',
    ])
  })

  it('an instance that moved into the range is in the result', () => {
    const text = change(
      'RECURRENCE-ID;TZID=America/Los_Angeles:20260309T090000',
      'DTSTART;TZID=America/Los_Angeles:20260410T090000',
      'SUMMARY:Standup (moved)',
    )
    expect(view(text, ['2026-04-01T00:00:00Z', '2026-05-01T00:00:00Z'])).toEqual([
      '04-10T09:00 Standup (moved) confirmed',
    ])
  })

  it('a cancelled instance stays one occurrence, with the status cancelled', () => {
    expect(
      view(
        change(
          'RECURRENCE-ID;TZID=America/Los_Angeles:20260309T090000',
          'DTSTART;TZID=America/Los_Angeles:20260309T090000',
          'STATUS:CANCELLED',
          'SUMMARY:Standup',
        ),
      )[1],
    ).toBe('03-09T09:00 Standup cancelled')
  })

  it('a change of another series changes nothing here', () => {
    const text = calendar(
      ...master,
      'BEGIN:VEVENT',
      'UID:other@example.test',
      'RECURRENCE-ID;TZID=America/Los_Angeles:20260309T090000',
      'DTSTART;TZID=America/Los_Angeles:20260309T120000',
      'SUMMARY:Other',
      'END:VEVENT',
    )
    expect(view(text)).toEqual([
      '03-02T09:00 Standup confirmed',
      '03-09T09:00 Standup confirmed',
      '03-09T12:00 Other confirmed',
      '03-16T09:00 Standup confirmed',
      '03-23T09:00 Standup confirmed',
    ])
  })

  it('works for an all-day series', () => {
    const text = calendar(
      ...vevent('DTSTART;VALUE=DATE:20260302', 'RRULE:FREQ=WEEKLY;COUNT=3', 'SUMMARY:Day'),
      ...vevent(
        'RECURRENCE-ID;VALUE=DATE:20260309',
        'DTSTART;VALUE=DATE:20260311',
        'SUMMARY:Moved day',
      ),
    )
    expect(expand(text).map(o => [o.start, o.end, o.event.title])).toEqual([
      ['2026-03-02', '2026-03-03', 'Day'],
      ['2026-03-11', '2026-03-12', 'Moved day'],
      ['2026-03-16', '2026-03-17', 'Day'],
    ])
  })

  it('an EXDATE and a changed instance work in one series', () => {
    expect(
      view(
        calendar(
          ...master.slice(0, -1),
          'EXDATE;TZID=America/Los_Angeles:20260316T090000',
          'END:VEVENT',
          ...vevent(
            'RECURRENCE-ID;TZID=America/Los_Angeles:20260323T090000',
            'DTSTART;TZID=America/Los_Angeles:20260323T110000',
            'SUMMARY:Late',
          ),
        ),
      ),
    ).toEqual([
      '03-02T09:00 Standup confirmed',
      '03-09T09:00 Standup confirmed',
      '03-23T11:00 Late confirmed',
    ])
  })
})

describe('the range', () => {
  const text = van('20260309T090000', undefined, ['DTEND;TZID=America/Los_Angeles:20260309T100000'])
  const inRange = (start: string, end: string) => starts(text, start, end, 'UTC').length

  // The event is 16:00 to 17:00 UTC.
  it('takes an event that overlaps the range', () => {
    expect(inRange('2026-03-09T16:30:00Z', '2026-03-09T16:45:00Z')).toBe(1)
    expect(inRange('2026-03-09T15:00:00Z', '2026-03-09T16:00:01Z')).toBe(1)
    expect(inRange('2026-03-09T16:59:59Z', '2026-03-09T18:00:00Z')).toBe(1)
  })

  it('does not take an event that only touches the range', () => {
    expect(inRange('2026-03-09T17:00:00Z', '2026-03-09T18:00:00Z')).toBe(0)
    expect(inRange('2026-03-09T15:00:00Z', '2026-03-09T16:00:00Z')).toBe(0)
  })

  it('takes a range with an offset', () => {
    expect(inRange('2026-03-09T09:00:00-07:00', '2026-03-09T09:30:00-07:00')).toBe(1)
  })

  it('takes an event of length zero at the start of the range, not at the end', () => {
    const zero = calendar(...vevent('DTSTART:20260309T160000Z'))
    expect(starts(zero, '2026-03-09T16:00:00Z', '2026-03-09T17:00:00Z', 'UTC')).toHaveLength(1)
    expect(starts(zero, '2026-03-09T15:00:00Z', '2026-03-09T16:00:00Z', 'UTC')).toHaveLength(0)
  })

  it('gives the occurrences of all events in the order of time', () => {
    const two = calendar(
      ...vevent('DTSTART:20260310T160000Z', 'RRULE:FREQ=DAILY;COUNT=2', 'SUMMARY:B'),
      'BEGIN:VEVENT',
      'UID:a@example.test',
      'DTSTART:20260309T160000Z',
      'RRULE:FREQ=DAILY;COUNT=3',
      'SUMMARY:A',
      'END:VEVENT',
    )
    expect(expand(two, 'UTC').map(o => `${o.event.title} ${o.start.slice(8, 10)}`)).toEqual([
      'A 09',
      'B 10',
      'A 10',
      'B 11',
      'A 11',
    ])
  })

  it('refuses a range or a zone that it cannot read', () => {
    const events = parseICalendar(text)
    expect(() => expandEvents(events, { start: 'now', end: '2026-03-10T00:00:00Z' })).toThrow(
      ICalError,
    )
    expect(() =>
      expandEvents(events, {
        start: '2026-03-09T00:00:00Z',
        end: '2026-03-10T00:00:00Z',
        timeZone: 'Mars/Olympus',
      }),
    ).toThrow(ICalError)
  })

  it('uses UTC when the caller names no zone', () => {
    expect(
      expandEvents(parseICalendar(text), { start: Y2026[0], end: Y2026[1] }).map(o => o.start),
    ).toEqual(['2026-03-09T16:00:00Z'])
  })
})

describe('all-day events and floating times', () => {
  it('an all-day series gives dates, and keeps its length in days', () => {
    const text = calendar(
      ...vevent(
        'DTSTART;VALUE=DATE:20260306',
        'DTEND;VALUE=DATE:20260308',
        'RRULE:FREQ=WEEKLY;COUNT=3',
      ),
    )
    expect(expand(text).map(o => [o.start, o.end, o.occurrenceId])).toEqual([
      ['2026-03-06', '2026-03-08', '2026-03-06'],
      ['2026-03-13', '2026-03-15', '2026-03-13'],
      ['2026-03-20', '2026-03-22', '2026-03-20'],
    ])
  })

  it('an all-day event is the day of the zone of the caller', () => {
    const text = calendar(...vevent('DTSTART;VALUE=DATE:20260309'))
    // 9 March in Auckland (+13:00) is 11:00 UTC on 8 March to 11:00 UTC on 9 March.
    const range = ['2026-03-08T11:00:00Z', '2026-03-08T12:00:00Z'] as const
    expect(starts(text, ...range, 'Pacific/Auckland')).toEqual(['2026-03-09'])
    expect(starts(text, ...range, LOS_ANGELES)).toEqual([])
    expect(starts(text, '2026-03-10T06:00:00Z', '2026-03-10T06:30:00Z', LOS_ANGELES)).toEqual([
      '2026-03-09',
    ])
  })

  it('a floating time is that wall time in the zone of the caller', () => {
    const text = calendar(
      ...vevent('DTSTART:20260307T090000', 'DTEND:20260307T100000', 'RRULE:FREQ=DAILY;COUNT=2'),
    )
    expect(expand(text, LOS_ANGELES).map(o => [o.start, o.end, o.occurrenceId])).toEqual([
      ['2026-03-07T09:00:00-08:00', '2026-03-07T10:00:00-08:00', '2026-03-07T09:00:00'],
      ['2026-03-08T09:00:00-07:00', '2026-03-08T10:00:00-07:00', '2026-03-08T09:00:00'],
    ])
    expect(starts(text, ...Y2026, 'Asia/Tokyo')).toEqual([
      '2026-03-07T09:00:00+09:00',
      '2026-03-08T09:00:00+09:00',
    ])
  })
})

describe('events that are not from an iCalendar text', () => {
  const event: CalendarEvent = {
    type: 'event',
    title: 'Review',
    // An offset that is not `Z`.
    start: '2026-03-02T09:00:00-08:00',
    end: '2026-03-02T09:30:00-08:00',
    timeZone: LOS_ANGELES,
    status: 'confirmed',
    transparency: 'busy',
    recurrence: { rule: 'FREQ=WEEKLY;COUNT=3', exceptions: ['2026-03-09T09:00:00-07:00'] },
  }

  it('expands an event of a connector', () => {
    expect(
      expandEvents([event], { start: Y2026[0], end: Y2026[1], timeZone: LOS_ANGELES }).map(
        o => o.start,
      ),
    ).toEqual(['2026-03-02T09:00:00-08:00', '2026-03-16T09:00:00-07:00'])
  })

  it('an event with a time and no zone name repeats in UTC', () => {
    expect(
      expandEvents(
        [{ ...event, timeZone: undefined, recurrence: { rule: 'FREQ=WEEKLY;COUNT=2' } }],
        {
          start: Y2026[0],
          end: Y2026[1],
        },
      ).map(o => o.start),
    ).toEqual(['2026-03-02T17:00:00Z', '2026-03-09T17:00:00Z'])
  })

  it('an event with no uid is never a change of another event', () => {
    const instance: CalendarEvent = {
      ...event,
      recurrence: undefined,
      occurrenceId: '2026-03-09T16:00:00Z',
    }
    expect(
      expandEvents([event, instance], { start: Y2026[0], end: Y2026[1], timeZone: 'UTC' }).map(
        o => o.start,
      ),
    ).toEqual(['2026-03-02T17:00:00Z', '2026-03-02T17:00:00Z', '2026-03-16T16:00:00Z'])
  })
})
