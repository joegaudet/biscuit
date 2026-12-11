import { describe, expect, it } from 'vitest'
import { linear, rateLimit, UNVERIFIED } from '../src/index.js'

const response = (headers: Record<string, string>, status = 200) => ({
  status,
  headers: new Headers(headers),
})

// The header names are from the docs of Linear and are not verified: see `src/unverified.ts`.
describe('rateLimit', () => {
  it('reads the request limit', () => {
    expect(
      rateLimit(
        response({
          'X-RateLimit-Requests-Limit': '1500',
          'X-RateLimit-Requests-Remaining': '1499',
          'X-RateLimit-Requests-Reset': '1796083200000',
        }),
      ),
    ).toEqual({ limit: 1500, remaining: 1499, resetAt: '2026-12-01T00:00:00.000Z' })
  })

  it('returns the tighter of the request limit and the complexity limit', () => {
    expect(
      rateLimit(
        response({
          'x-ratelimit-requests-limit': '1500',
          'x-ratelimit-requests-remaining': '1000',
          'x-ratelimit-requests-reset': '1796083200000',
          'x-ratelimit-complexity-limit': '250000',
          'x-ratelimit-complexity-remaining': '5000',
          'x-ratelimit-complexity-reset': '1796086800000',
        }),
      ),
    ).toEqual({ limit: 250000, remaining: 5000, resetAt: '2026-12-01T01:00:00.000Z' })
  })

  it('accepts a reset in epoch seconds or as a date', () => {
    const seconds = rateLimit(response({ 'x-ratelimit-requests-reset': '1796083200' }))
    expect(seconds).toEqual({ resetAt: '2026-12-01T00:00:00.000Z' })
    const date = rateLimit(response({ 'x-ratelimit-requests-reset': '2026-12-01T00:00:00Z' }))
    expect(date).toEqual({ resetAt: '2026-12-01T00:00:00.000Z' })
  })

  it('reads what it can and drops what it cannot', () => {
    expect(
      rateLimit(
        response({
          'x-ratelimit-requests-limit': 'many',
          'x-ratelimit-requests-remaining': '0',
          'x-ratelimit-requests-reset': 'soon',
        }),
      ),
    ).toEqual({ remaining: 0 })
    expect(rateLimit(response({ 'x-ratelimit-requests-remaining': ' ' }))).toBeUndefined()
  })

  it('returns nothing with no header', () => {
    expect(rateLimit(response({}))).toBeUndefined()
    expect(rateLimit(response({ 'content-type': 'application/json' }, 400))).toBeUndefined()
  })

  it('is on the connector, with the names in one place', () => {
    expect(linear.rateLimit).toBe(rateLimit)
    expect(UNVERIFIED.rateLimitHeaders.requests.remaining).toBe('x-ratelimit-requests-remaining')
  })
})
