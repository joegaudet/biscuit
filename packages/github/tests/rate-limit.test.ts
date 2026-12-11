import { describe, expect, it } from 'vitest'
import { githubRateLimit } from '../src/base.js'

const now = new Date('2026-12-11T00:00:00Z')

describe('rate limit', () => {
  it('reads the primary limit from the X-RateLimit headers', () => {
    // The header names are in the schema (components/headers). The values are hand-made.
    const headers = new Headers({
      'X-RateLimit-Limit': '5000',
      'X-RateLimit-Remaining': '4999',
      'X-RateLimit-Reset': '1796947200',
    })
    expect(githubRateLimit({ status: 200, headers }, now)).toEqual({
      limit: 5000,
      remaining: 4999,
      resetAt: '2026-12-11T00:00:00.000Z',
    })
  })

  it('reads a used-up primary limit on a 403', () => {
    const headers = new Headers({
      'x-ratelimit-limit': '60',
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': '1796947260',
    })
    expect(githubRateLimit({ status: 403, headers }, now)).toEqual({
      limit: 60,
      remaining: 0,
      resetAt: '2026-12-11T00:01:00.000Z',
    })
  })

  it('reads a secondary limit from Retry-After on a 403 or a 429', () => {
    for (const status of [403, 429]) {
      const headers = new Headers({
        'retry-after': '30',
        'x-ratelimit-remaining': '4000',
        'x-ratelimit-limit': '5000',
      })
      expect(githubRateLimit({ status, headers }, now)).toEqual({
        limit: 5000,
        remaining: 0,
        resetAt: '2026-12-11T00:00:30.000Z',
      })
    }
  })

  it('ignores Retry-After on a status that is no limit, and returns nothing with no header', () => {
    expect(
      githubRateLimit({ status: 503, headers: new Headers({ 'retry-after': '5' }) }, now),
    ).toBeUndefined()
    expect(githubRateLimit({ status: 200, headers: new Headers() }, now)).toBeUndefined()
  })
})
