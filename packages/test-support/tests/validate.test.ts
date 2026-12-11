import { describe, expect, it } from 'vitest'
import { recordProblems } from '../src/index.js'

const connector = {
  id: 'cal',
  types: [{ name: 'event', title: 'Event', shared: 'event' as const }],
}

const event = {
  type: 'event',
  title: 'Standup',
  start: '2026-03-09T16:00:00Z',
  end: '2026-03-09T16:15:00Z',
  timeZone: 'America/Vancouver',
  status: 'confirmed',
  transparency: 'busy',
  organizer: { email: 'ada@example.test' },
  attendees: [{ email: 'grace@example.test', response: 'accepted', role: 'optional' }],
  calendar: { connector: 'cal', type: 'calendar', id: 'work' },
  recurrence: { rule: 'FREQ=WEEKLY;BYDAY=MO', exceptions: ['2026-03-16T16:00:00Z'] },
}

const problems = (shared: object): string[] =>
  recordProblems({ connector: 'cal', type: 'event', id: 'e1', data: {}, shared }, connector)

describe('recordProblems: the event shared type', () => {
  it('accepts a time with a zone, an all-day event and a floating time', () => {
    expect(problems(event)).toEqual([])
    expect(problems({ ...event, start: '2026-03-09', end: '2026-03-10', allDay: true })).toEqual([])
    expect(
      problems({
        ...event,
        start: '2026-03-09T09:00:00',
        end: '2026-03-09T09:15:00',
        timeZone: undefined,
        recurrence: { exceptions: ['2026-03-16T09:00:00'] },
      }),
    ).toEqual([])
    expect(
      problems({
        ...event,
        recurrence: undefined,
        series: { connector: 'cal', type: 'event', id: 'e0' },
        occurrenceId: '2026-03-09T16:00:00Z',
      }),
    ).toEqual([])
  })

  it('reports a bad status, transparency or response', () => {
    expect(problems({ ...event, status: 'maybe' })).toEqual([
      '`shared.status` must be confirmed, tentative or cancelled',
    ])
    expect(problems({ ...event, transparency: 'opaque' })).toEqual([
      '`shared.transparency` must be busy or free',
    ])
    expect(
      problems({ ...event, attendees: [{ email: 'a@example.test', response: 'yes' }] }),
    ).toEqual(['`shared.attendees` must be a list of attendees, each with a `response`'])
  })

  it('reports times that are missing, of a bad form or of two forms', () => {
    expect(problems({ ...event, start: undefined })).toContain(
      '`shared.start` must be an ISO time, a date or a floating time, got undefined',
    )
    expect(problems({ ...event, end: 'Monday' })).toContain(
      '`shared.end` must be an ISO time, a date or a floating time, got "Monday"',
    )
    expect(problems({ ...event, end: '2026-03-10' })).toEqual([
      '`shared.start` and `shared.end` must have the same form',
    ])
    expect(problems({ ...event, allDay: true })).toEqual([
      '`shared.allDay` is true only when `shared.start` is a date',
    ])
    expect(problems({ ...event, occurrenceId: 'first' })).toEqual([
      '`shared.occurrenceId` must be an ISO time, a date or a floating time, got "first"',
    ])
    expect(problems({ ...event, recurrence: { rule: 'RRULE:FREQ=DAILY' } })).toEqual([
      '`shared.recurrence.rule` must be an RFC 5545 rule that starts with `FREQ=`',
    ])
    expect(problems({ ...event, recurrence: { exceptions: ['soon'] } })).toEqual([
      '`shared.recurrence.exceptions` must be a list of times in the form of `start`',
    ])
  })

  it('reports a bad ref', () => {
    expect(problems({ ...event, calendar: 'work' })).toEqual([
      '`shared.calendar` must be a record ref',
    ])
    expect(problems({ ...event, organizer: { person: 'ada' } })).toEqual([
      '`shared.organizer.person` must be a record ref',
    ])
  })
})
