// iCalendar text to events.
import type {
  AttendeeResponse,
  AttendeeRole,
  CalendarEvent,
  EventAttendee,
  EventParty,
  EventRecurrence,
} from '@biscuit-ts/core'
import { parseComponents, unescapeText, type Component, type Line } from './lines.js'
import { parseRule, ruleTimes, type Rule } from './rrule.js'
import { DAY, ICalError, dateText, instantText, isZone, toInstant, wallText } from './zone.js'

// ───────────────────────────── values ─────────────────────────────

interface DateValue {
  /** A wall time. For `utc`, an instant. */
  readonly wall: number
  readonly kind: 'date' | 'local' | 'utc'
}

function parseDateValue(raw: string): DateValue {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i.exec(raw.trim())
  if (!match) throw new ICalError(`"${raw}" is not a date or a time.`)
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(part => Number(part ?? 0))
  const wall = Date.UTC(year!, month! - 1, day, hour, minute, second)
  return { wall, kind: match[4] === undefined ? 'date' : match[7] ? 'utc' : 'local' }
}

/** A DURATION: the wall days, and the exact milliseconds after them. */
function parseDuration(raw: string): { days: number; ms: number } {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim(),
  )
  if (!match || raw.trim().length < 3) throw new ICalError(`"${raw}" is not a duration.`)
  const [weeks, days, hours, minutes, seconds] = match.slice(2).map(part => Number(part ?? 0))
  const sign = match[1] === '-' ? -1 : 1
  return {
    days: sign * (weeks! * 7 + days!),
    ms: sign * ((hours! * 60 + minutes!) * 60 + seconds!) * 1000,
  }
}

function parseOffset(raw: string): number {
  const match = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(raw.trim())
  if (!match) throw new ICalError(`"${raw}" is not a UTC offset.`)
  const seconds = (Number(match[2]) * 60 + Number(match[3])) * 60 + Number(match[4] ?? 0)
  return (match[1] === '-' ? -1 : 1) * seconds * 1000
}

// ───────────────────────────── time zones ─────────────────────────────

interface Zone {
  /** The IANA name. Absent for a VTIMEZONE that fits no zone of the platform. */
  readonly name?: string
  instant(wall: number): number
}

interface Observance {
  readonly start: number
  readonly from: number
  readonly to: number
  readonly rule?: Rule
  readonly dates: readonly number[]
}

const first = (component: Component, name: string): Line | undefined =>
  component.lines.find(line => line.name === name)
const all = (component: Component, name: string): Line[] =>
  component.lines.filter(line => line.name === name)

function need(component: Component, name: string): Line {
  const line = first(component, name)
  if (!line) throw new ICalError(`${component.name} has no ${name}.`)
  return line
}

/** The offset of a VTIMEZONE at a wall time: the offset of the last change before it. */
function vtimezoneOffsets(component: Component): (wall: number) => number {
  const observances = component.children
    .filter(child => child.name === 'STANDARD' || child.name === 'DAYLIGHT')
    .map((child): Observance => {
      const rule = first(child, 'RRULE')
      return {
        start: parseDateValue(need(child, 'DTSTART').value).wall,
        from: parseOffset(need(child, 'TZOFFSETFROM').value),
        to: parseOffset(need(child, 'TZOFFSETTO').value),
        ...(rule ? { rule: parseRule(rule.value) } : {}),
        dates: all(child, 'RDATE').flatMap(line =>
          line.value.split(',').map(item => parseDateValue(item).wall),
        ),
      }
    })
    .sort((a, b) => a.start - b.start)
  if (observances.length === 0) throw new ICalError('A VTIMEZONE has no STANDARD and no DAYLIGHT.')

  const lastChange = (observance: Observance, wall: number): number | undefined => {
    let last: number | undefined
    const take = (time: number): void => {
      if (time <= wall && (last === undefined || time > last)) last = time
    }
    take(observance.start)
    observance.dates.forEach(take)
    if (observance.rule) {
      // UNTIL of a zone rule is in UTC. The change is at a wall time of the offset before it.
      const until =
        observance.rule.until === undefined
          ? Infinity
          : parseDateValue(observance.rule.until).wall + observance.from
      let left = observance.rule.count ?? Infinity
      // Most zone rules are yearly from a start long ago. Such a rule can start one year
      // before the wall time, with the month, the day and the time of its start.
      const from = new Date(observance.start)
      const { freq, interval, count } = observance.rule
      if (freq === 'YEARLY' && interval === 1 && count === undefined) {
        from.setUTCFullYear(Math.max(from.getUTCFullYear(), new Date(wall).getUTCFullYear() - 1))
      }
      for (const time of ruleTimes(observance.rule, from.getTime(), wall)) {
        if (time > wall || time > until || left-- <= 0) break
        take(time)
      }
    }
    return last
  }

  return wall => {
    let best: { at: number; observance: Observance } | undefined
    for (const observance of observances) {
      const at = lastChange(observance, wall)
      if (at !== undefined && (best === undefined || at > best.at)) best = { at, observance }
    }
    if (!best) return observances[0]!.from
    const { from, to } = best.observance
    // A wall time that the change skips uses the offset before, as `toInstant` does.
    return to > from && wall - best.at < to - from ? from : to
  }
}

/** An IANA zone with the offsets of a VTIMEZONE in each month of one year. */
function matchZone(offsetAt: (wall: number) => number, year: number): string | undefined {
  const samples = Array.from({ length: 12 }, (_, month) => Date.UTC(year, month, 15, 12))
  const wanted = samples.map(offsetAt)
  return Intl.supportedValuesOf('timeZone').find(zone =>
    samples.every((wall, index) => wall - toInstant(zone, wall) === wanted[index]),
  )
}

function zoneReader(components: readonly Component[]): (tzid: string, wall: number) => Zone {
  const definitions = new Map<string, Component>()
  for (const component of components) {
    if (component.name === 'VTIMEZONE') definitions.set(need(component, 'TZID').value, component)
    else if (component.name === 'VCALENDAR') {
      for (const child of component.children) {
        if (child.name === 'VTIMEZONE') definitions.set(need(child, 'TZID').value, child)
      }
    }
  }
  const known = new Map<string, Zone>()
  const platform = (name: string): Zone => ({ name, instant: wall => toInstant(name, wall) })

  return (tzid, wall) => {
    let zone = known.get(tzid)
    if (zone) return zone
    // Some writers put a prefix before the name: `/mozilla.org/20050126_1/Europe/Berlin`.
    const tail = /[A-Za-z_]+\/[A-Za-z0-9_+-]+(?:\/[A-Za-z_]+)?$/.exec(tzid)?.[0]
    const definition = definitions.get(tzid)
    if (isZone(tzid)) zone = platform(tzid)
    else if (tail !== undefined && isZone(tail)) zone = platform(tail)
    else if (definition) {
      // A name of Windows, such as "Pacific Standard Time", with its rules in the text.
      const offsetAt = vtimezoneOffsets(definition)
      const name = matchZone(offsetAt, new Date(wall).getUTCFullYear())
      zone = name === undefined ? { instant: time => time - offsetAt(time) } : platform(name)
    } else {
      throw new ICalError(
        `The time zone "${tzid}" is not known, and the calendar has no VTIMEZONE for it.`,
      )
    }
    known.set(tzid, zone)
    return zone
  }
}

// ───────────────────────────── events ─────────────────────────────

const RESPONSES: Readonly<Record<string, AttendeeResponse>> = {
  ACCEPTED: 'accepted',
  DECLINED: 'declined',
  TENTATIVE: 'tentative',
}

function party(line: Line): EventParty {
  const email = /^mailto:(.+)$/i.exec(line.value.trim())?.[1]
  const name = line.params.CN
  return {
    ...(name === undefined || name === '' ? {} : { name }),
    ...(email === undefined ? {} : { email }),
  }
}

function attendee(line: Line): EventAttendee {
  const type = line.params.CUTYPE?.toUpperCase()
  const role = line.params.ROLE?.toUpperCase()
  const mapped: AttendeeRole | undefined =
    type === 'ROOM' || type === 'RESOURCE'
      ? 'resource'
      : role === 'OPT-PARTICIPANT' || role === 'NON-PARTICIPANT'
        ? 'optional'
        : role === undefined
          ? undefined
          : 'required'
  return {
    ...party(line),
    // A delegated invitation has no answer of this person.
    response: RESPONSES[line.params.PARTSTAT?.toUpperCase() ?? ''] ?? 'needs-action',
    ...(mapped === undefined ? {} : { role: mapped }),
  }
}

const MEETING_PROPERTIES = ['CONFERENCE', 'X-GOOGLE-CONFERENCE', 'X-MICROSOFT-SKYPETEAMSMEETINGURL']

function toEvent(
  component: Component,
  zoneOf: (tzid: string, wall: number) => Zone,
): CalendarEvent {
  /** One date or time value, as a text in the form of `CalendarEvent.start`. */
  const read = (raw: string, tzid: string | undefined): { text: string; zone?: Zone } => {
    const value = parseDateValue(raw)
    if (value.kind === 'date') return { text: dateText(value.wall) }
    if (value.kind === 'utc') return { text: instantText(value.wall) }
    if (tzid === undefined) return { text: wallText(value.wall) }
    const zone = zoneOf(tzid, value.wall)
    return { text: instantText(zone.instant(value.wall)), zone }
  }
  const time = (line: Line) => read(line.value, line.params.TZID)
  const times = (name: string): string[] =>
    all(component, name).flatMap(line =>
      // A PERIOD of RDATE is `start/end` or `start/duration`. The start is the occurrence.
      line.value.split(',').map(item => read(item.split('/')[0]!, line.params.TZID).text),
    )
  const text = (name: string): string | undefined => {
    const line = first(component, name)
    return line === undefined ? undefined : unescapeText(line.value)
  }

  const startLine = need(component, 'DTSTART')
  const startValue = parseDateValue(startLine.value)
  const start = time(startLine)
  const allDay = startValue.kind === 'date'
  const timeZone = startValue.kind === 'utc' ? 'UTC' : start.zone?.name

  const endLine = first(component, 'DTEND')
  const durationLine = first(component, 'DURATION')
  let end: string
  if (endLine) end = time(endLine).text
  else {
    const duration = durationLine
      ? parseDuration(durationLine.value)
      : { days: allDay ? 1 : 0, ms: 0 }
    // The days of a duration are wall days. The rest is exact time (section 3.3.6).
    const wall = startValue.wall + duration.days * DAY
    if (allDay) end = dateText(wall + duration.ms)
    else if (startValue.kind === 'utc') end = instantText(wall + duration.ms)
    else if (start.zone) end = instantText(start.zone.instant(wall) + duration.ms)
    else end = wallText(wall + duration.ms)
  }

  const rule = first(component, 'RRULE')?.value
  const dates = times('RDATE')
  const exceptions = times('EXDATE')
  const recurrence: EventRecurrence = {
    ...(rule === undefined ? {} : { rule: rule.trim() }),
    ...(dates.length === 0 ? {} : { dates }),
    ...(exceptions.length === 0 ? {} : { exceptions }),
  }

  const status = first(component, 'STATUS')?.value.trim().toUpperCase()
  const organizer = first(component, 'ORGANIZER')
  const attendees = all(component, 'ATTENDEE').map(attendee)
  const occurrence = first(component, 'RECURRENCE-ID')
  const meeting = MEETING_PROPERTIES.map(name => first(component, name)?.value.trim()).find(
    value => value !== undefined && value !== '',
  )
  const optional = {
    uid: text('UID'),
    title: text('SUMMARY'),
    description: text('DESCRIPTION'),
    location: text('LOCATION'),
    meetingUrl: meeting,
    timeZone,
    allDay: allDay ? true : undefined,
    organizer: organizer ? party(organizer) : undefined,
    attendees: attendees.length === 0 ? undefined : attendees,
    recurrence: Object.keys(recurrence).length === 0 ? undefined : recurrence,
    occurrenceId: occurrence ? time(occurrence).text : undefined,
  }
  return {
    type: 'event',
    ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
    start: start.text,
    end,
    status:
      status === 'TENTATIVE' ? 'tentative' : status === 'CANCELLED' ? 'cancelled' : 'confirmed',
    transparency:
      first(component, 'TRANSP')?.value.trim().toUpperCase() === 'TRANSPARENT' ? 'free' : 'busy',
  }
}

/**
 * Reads each VEVENT of an iCalendar text. A changed instance of a series is its own event,
 * with the `uid` of the series and an `occurrenceId`. Throws `ICalError` for a text that it
 * cannot read.
 */
export function parseICalendar(text: string): CalendarEvent[] {
  const components = parseComponents(text)
  const zoneOf = zoneReader(components)
  return components
    .flatMap(component => (component.name === 'VCALENDAR' ? component.children : [component]))
    .filter(component => component.name === 'VEVENT')
    .map(component => toEvent(component, zoneOf))
}
