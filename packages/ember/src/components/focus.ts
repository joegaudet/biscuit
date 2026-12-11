import { modifier } from 'ember-modifier'

/** `{{focusWhen condition}}`: moves the focus to the element when the condition is true. */
export const focusWhen = modifier((element: HTMLElement, [when]: [boolean]) => {
  if (when) element.focus()
})

const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** An ISO time in the locale of the browser. The text itself when it is not a time. */
export function formatTime(iso: string | undefined): string {
  if (iso === undefined) return ''
  const time = Date.parse(iso)
  return Number.isNaN(time) ? iso : formatter.format(time)
}

/**
 * A start or an end of an event, in the locale of the browser. A time with a zone shows in the
 * zone of the event. A date and a floating time show as they are. The text itself when it is
 * not a time.
 */
export function formatEventTime(value: string, timeZone?: string): string {
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const hasZone = /(Z|[+-]\d{2}:\d{2})$/.test(value)
  // A date and a floating time have no zone. Read and show them in UTC, so they do not move.
  const time = Date.parse(isDate || hasZone ? value : `${value}Z`)
  if (Number.isNaN(time)) return value
  const options: Intl.DateTimeFormatOptions = isDate
    ? { dateStyle: 'medium', timeZone: 'UTC' }
    : hasZone
      ? { dateStyle: 'medium', timeStyle: 'long', ...(timeZone ? { timeZone } : {}) }
      : { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }
  try {
    return new Intl.DateTimeFormat(undefined, options).format(time)
  } catch {
    // The zone name of a service is not a zone that the browser knows.
    return formatter.format(time)
  }
}
