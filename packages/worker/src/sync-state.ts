// `SyncState` has one free text field, `error`. The worker keeps two facts in it that the
// contract has no field for: the count of failures in a row, and a rate-limit wait. The text
// stays readable for a person:
//
//   failed 3 times: GET https://api.example.test/issues returned 500.
//   rate-limited until 2026-12-11T10:15:00.000Z
import type { Credentials, SyncState } from '@biscuit-ts/core'
import { isError, isString } from '@sindresorhus/is'

const FAILED = /^failed (\d+) times?: ([\s\S]*)$/
const LIMITED = /^rate-limited until (\S+)$/
const MAX_ERROR_LENGTH = 500

export type SyncIssue =
  | { readonly kind: 'none' }
  | { readonly kind: 'failed'; readonly failures: number; readonly message: string }
  | { readonly kind: 'rate-limited'; readonly until: string }

export function readIssue(error: string | undefined): SyncIssue {
  if (error === undefined || error === '') return { kind: 'none' }
  const limited = LIMITED.exec(error)
  if (limited?.[1] !== undefined && !Number.isNaN(Date.parse(limited[1]))) {
    return { kind: 'rate-limited', until: limited[1] }
  }
  const failed = FAILED.exec(error)
  if (failed) return { kind: 'failed', failures: Number(failed[1]), message: failed[2] ?? '' }
  // Text that another writer put there counts as one failure.
  return { kind: 'failed', failures: 1, message: error }
}

export function failuresOf(state: Pick<SyncState, 'error'> | undefined): number {
  const issue = readIssue(state?.error)
  return issue.kind === 'failed' ? issue.failures : 0
}

export function failedText(failures: number, message: string): string {
  return `failed ${failures} ${failures === 1 ? 'time' : 'times'}: ${message}`
}

export function limitedText(until: Date): string {
  return `rate-limited until ${until.toISOString()}`
}

function secretsOf(credentials: Credentials | undefined): string[] {
  if (!credentials) return []
  return [
    credentials.accessToken,
    credentials.refreshToken,
    ...Object.values(credentials.extra ?? {}),
  ].filter((value): value is string => isString(value) && value.length >= 4)
}

/**
 * The text of an error, safe to store and to log: each credential value of the connection is
 * cut out, an `Authorization`-style token is cut out, and the text is capped.
 */
export function safeErrorText(error: unknown, credentials?: Credentials): string {
  let text = isError(error) ? error.message : isString(error) ? error : 'Unknown error.'
  for (const secret of secretsOf(credentials)) text = text.split(secret).join('[redacted]')
  text = text.replace(/\b(bearer|basic|token)\s+[\w.~+/=-]{8,}/gi, '$1 [redacted]')
  if (text.length > MAX_ERROR_LENGTH) text = `${text.slice(0, MAX_ERROR_LENGTH)}…`
  return text === '' ? 'Unknown error.' : text
}
