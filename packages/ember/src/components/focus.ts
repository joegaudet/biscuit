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
