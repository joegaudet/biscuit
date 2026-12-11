import type { RateLimit, ResponseClass } from '@biscuit-ts/core'

function integer(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

/**
 * Reads the rate limit of a GitHub response.
 * - The primary limit: `X-RateLimit-Limit`, `-Remaining` and `-Reset` (seconds since 1970).
 * - A secondary limit: a 403 or a 429 with `Retry-After` (seconds). Then `remaining` is 0 and
 *   `resetAt` is the end of the wait.
 */
export function githubRateLimit(
  response: { status: number; headers: Headers },
  now: Date = new Date(),
): RateLimit | undefined {
  const { headers } = response
  const limit = integer(headers.get('x-ratelimit-limit'))
  const remaining = integer(headers.get('x-ratelimit-remaining'))
  const reset = integer(headers.get('x-ratelimit-reset'))
  const limited = response.status === 403 || response.status === 429
  const retryAfter = limited ? integer(headers.get('retry-after')) : undefined
  if (retryAfter !== undefined) {
    return {
      ...(limit === undefined ? {} : { limit }),
      remaining: 0,
      resetAt: new Date(now.getTime() + Math.max(0, retryAfter) * 1000).toISOString(),
    }
  }
  if (limit === undefined && remaining === undefined && reset === undefined) return undefined
  return {
    ...(limit === undefined ? {} : { limit }),
    ...(remaining === undefined ? {} : { remaining }),
    ...(reset === undefined ? {} : { resetAt: new Date(reset * 1000).toISOString() }),
  }
}

/**
 * `Connector.classify` of GitHub. GitHub reports a used-up limit with a 403 as well as a 429:
 *
 * - A secondary limit: a 403 or a 429 with `Retry-After` (seconds).
 * - The primary limit: a 403 or a 429 with `X-RateLimit-Remaining: 0`. The wait ends at
 *   `X-RateLimit-Reset`.
 *
 * The HTTP client of core then treats the response as it treats a 429: it waits and tries
 * again when the wait is short, else it throws `RATE_LIMITED`. A 403 with neither header is a
 * plain refusal, and stays `UPSTREAM`.
 */
export function githubClassify(response: {
  status: number
  headers: Headers
}): ResponseClass | undefined {
  if (response.status !== 403 && response.status !== 429) return undefined
  const { headers } = response
  const retryAfter = integer(headers.get('retry-after'))
  if (retryAfter !== undefined) {
    return { kind: 'rate-limited', retryAfterSeconds: Math.max(0, retryAfter) }
  }
  if (integer(headers.get('x-ratelimit-remaining')) !== 0) return undefined
  const reset = integer(headers.get('x-ratelimit-reset'))
  return {
    kind: 'rate-limited',
    ...(reset === undefined ? {} : { resetAt: new Date(reset * 1000).toISOString() }),
  }
}
