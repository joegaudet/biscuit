import { describe, expect, it } from 'vitest'
import { busyBlock, type CalendarEvent } from '../src/index.js'

const event: CalendarEvent = {
  type: 'event',
  title: 'Salary review',
  description: 'Private notes',
  start: '2026-03-09T16:00:00Z',
  end: '2026-03-09T17:00:00Z',
  timeZone: 'America/Vancouver',
  status: 'confirmed',
  transparency: 'busy',
  location: 'Room 4',
  meetingUrl: 'https://meet.example.test/abc',
  organizer: { email: 'ada@example.test' },
  attendees: [{ email: 'grace@example.test', response: 'accepted' }],
}

describe('busyBlock (FR-A5)', () => {
  it('gives only the time of a busy event', () => {
    expect(busyBlock(event)).toEqual({
      start: '2026-03-09T16:00:00Z',
      end: '2026-03-09T17:00:00Z',
      timeZone: 'America/Vancouver',
    })
  })

  it('keeps the all-day mark', () => {
    const day: CalendarEvent = { ...event, start: '2026-03-09', end: '2026-03-10', allDay: true }
    expect(busyBlock(day)).toEqual({
      start: '2026-03-09',
      end: '2026-03-10',
      allDay: true,
      timeZone: 'America/Vancouver',
    })
  })

  it('counts a tentative event as busy', () => {
    expect(busyBlock({ ...event, status: 'tentative' })).toBeDefined()
  })

  it('gives nothing for a free event or a cancelled event', () => {
    expect(busyBlock({ ...event, transparency: 'free' })).toBeUndefined()
    expect(busyBlock({ ...event, status: 'cancelled' })).toBeUndefined()
  })
})
