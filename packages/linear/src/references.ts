import type { Reference } from '@biscuit-ts/core'
import { ref } from './records.js'
import { UNVERIFIED } from './unverified.js'

const HOST = UNVERIFIED.webHost.replace(/\./g, '\\.')

/**
 * Finds issue URLs: `https://linear.app/<workspace>/issue/ENG-42/some-title`.
 * The ref is the issue with the id `ENG-42`. The key goes to upper case.
 */
export const issueUrlReference: Reference = {
  pattern: new RegExp(
    `https?://${HOST}/[A-Za-z0-9][A-Za-z0-9_-]*/issue/([A-Za-z][A-Za-z0-9]*-[1-9][0-9]*)(?![A-Za-z0-9])(?:/[^\\s<>()\\[\\]"'\`]*)?`,
    'g',
  ),
  resolve: match => (match[1] ? ref('issue', match[1].toUpperCase()) : undefined),
}

/**
 * Finds bare keys such as `ENG-42`, for the team keys that you name.
 * A key with no known team is not a reference: `UTF-8` and `SHA-256` look the same.
 * The connector cannot read the teams of the mirror here, so the host app passes the keys.
 */
export function issueKeyReference(teamKeys: readonly string[]): Reference {
  const keys = new Set(teamKeys.map(key => key.toUpperCase()))
  return {
    // No letter, digit, `-`, `/` or `.` before the key: a key in a URL or a longer word is skipped.
    pattern:
      /(?<![A-Za-z0-9/.-])([A-Z][A-Z0-9]{0,9})-([1-9][0-9]{0,8})(?![A-Za-z0-9]|-[A-Za-z0-9])/g,
    resolve(match) {
      const key = match[1]
      const number = match[2]
      if (!key || !number || !keys.has(key)) return undefined
      return ref('issue', `${key}-${number}`)
    },
  }
}
