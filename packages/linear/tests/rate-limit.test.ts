import { describe, expect, it } from 'vitest'
import { isBiscuitError } from '@biscuit-ts/core'
import { harness } from '@biscuit-ts/test-support'
import { classify, linear, rateLimit, UNVERIFIED } from '../src/index.js'
import { routes } from './routes.js'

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

// Synthetic: the body has the error shape of the GraphQL specification (`errors[].message`,
// `errors[].extensions`). The status 400 and the code `RATELIMITED` are from the docs of Linear
// and are not verified: see `UNVERIFIED.rateLimited`. No response here was recorded.
const LIMITED = {
  errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }],
}

describe('classify', () => {
  const classified = (status: number, data: unknown) =>
    classify({ status, headers: new Headers(), data })

  it('names a 400 with the RATELIMITED code a rate limit', () => {
    expect(UNVERIFIED.rateLimited).toEqual({ status: 400, code: 'RATELIMITED' })
    expect(classified(400, LIMITED)).toEqual({ kind: 'rate-limited' })
    expect(
      classified(400, {
        errors: [{ message: 'Bad variable' }, ...LIMITED.errors],
      }),
    ).toEqual({ kind: 'rate-limited' })
  })

  it('leaves each other response to the default rules', () => {
    expect(classified(200, LIMITED)).toBeUndefined()
    expect(classified(400, { errors: [{ message: 'Bad variable' }] })).toBeUndefined()
    expect(
      classified(400, { errors: [{ message: 'x', extensions: { code: 'INVALID_INPUT' } }] }),
    ).toBeUndefined()
    expect(classified(400, 'Bad Request')).toBeUndefined()
    expect(classified(400, undefined)).toBeUndefined()
    expect(classified(500, LIMITED)).toBeUndefined()
  })

  it('is the classify of the connector', () => {
    expect(linear.classify).toBe(classify)
  })

  it('makes an action wait and try again after a rate-limited 400', async () => {
    const h = await harness(linear, { routes })
    h.service.fail({ status: 400, times: 2, body: LIMITED })
    const page = await h.run<{ nodes: unknown[] }>('linear.issues.list', { first: 2 })
    expect(page.nodes).toHaveLength(2)
    expect(h.service.requests.map(request => request.simulated)).toEqual([400, 400, undefined])
  })

  it('fails with RATE_LIMITED when the limit stays spent, with the reset of the header', async () => {
    const now = () => new Date('2026-12-11T00:00:00Z')
    const h = await harness(linear, { routes, now })
    h.service.fail({
      status: 400,
      times: 10,
      body: LIMITED,
      headers: {
        [UNVERIFIED.rateLimitHeaders.requests.remaining]: '0',
        // One hour after `now`, in epoch milliseconds. The client does not wait that long.
        [UNVERIFIED.rateLimitHeaders.requests.reset]: String(Date.parse('2026-12-11T01:00:00Z')),
      },
    })
    const error = await h.run('linear.issues.list', { first: 2 }).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'RATE_LIMITED')).toBe(true)
    expect(error).toMatchObject({
      status: 400,
      details: { rateLimit: { remaining: 0, resetAt: '2026-12-11T01:00:00.000Z' } },
    })
    expect(h.service.requests).toHaveLength(1)
  })

  it('keeps another 400 an UPSTREAM error, with no retry', async () => {
    const h = await harness(linear, { routes })
    h.service.fail({ status: 400, body: { errors: [{ message: 'Bad variable' }] } })
    const error = await h.run('linear.issues.list', { first: 2 }).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect(h.service.requests).toHaveLength(1)
  })
})
