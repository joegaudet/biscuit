import { describe, expect, it } from 'vitest'
import { isBiscuitError } from '@biscuit-ts/core'
import { harness, reply } from '@biscuit-ts/test-support'
import { githubClassify, githubConnector, githubRateLimit } from '../src/base.js'
import { actions as issueActions } from '../src/.generated/issues/entry.js'
import { installConnection } from './helpers.js'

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

describe('classify', () => {
  const classify = (status: number, headers: Record<string, string>) =>
    githubClassify({ status, headers: new Headers(headers) })

  it('names a 403 or a 429 with Retry-After a rate limit', () => {
    for (const status of [403, 429]) {
      expect(classify(status, { 'retry-after': '30' })).toEqual({
        kind: 'rate-limited',
        retryAfterSeconds: 30,
      })
    }
  })

  it('names a 403 or a 429 with X-RateLimit-Remaining: 0 a rate limit, with the reset', () => {
    for (const status of [403, 429]) {
      expect(
        classify(status, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796947260' }),
      ).toEqual({ kind: 'rate-limited', resetAt: '2026-12-11T00:01:00.000Z' })
    }
    expect(classify(403, { 'x-ratelimit-remaining': '0' })).toEqual({ kind: 'rate-limited' })
  })

  it('leaves each other response to the default rules', () => {
    expect(classify(403, { 'x-ratelimit-remaining': '4000' })).toBeUndefined()
    expect(classify(403, {})).toBeUndefined()
    expect(classify(429, {})).toBeUndefined()
    expect(classify(200, { 'x-ratelimit-remaining': '0' })).toBeUndefined()
    expect(classify(404, { 'retry-after': '5' })).toBeUndefined()
    expect(classify(503, { 'retry-after': '5' })).toBeUndefined()
  })

  // The path is in the schema (`issues/get`). The bodies are hand-made: `message` is the one
  // field of the `basic-error` schema that the test reads.
  const ISSUE = '/repos/{owner}/{repo}/issues/{issue_number}'
  const input = { owner: 'octocat', repo: 'hello-world', issue_number: 1 }
  const connector = githubConnector({ actions: issueActions, now: () => now })

  it('makes an action wait for a secondary limit on a 403, then run', async () => {
    const h = await harness(connector, {
      connection: installConnection,
      routes: service => service.on('GET', ISSUE, { number: 1, title: 'Found a bug' }),
    })
    h.service.fail({
      status: 403,
      path: ISSUE,
      headers: { 'retry-after': '2' },
      body: { message: 'You have exceeded a secondary rate limit.' },
    })
    expect(await h.run('github.issues.get', input)).toMatchObject({ number: 1 })
    expect(h.service.requestsTo('GET', ISSUE)).toHaveLength(2)
  })

  it('makes an action fail with RATE_LIMITED for a used-up primary limit on a 403', async () => {
    const h = await harness(connector, {
      connection: installConnection,
      now: () => now,
      routes: service =>
        service.on('GET', ISSUE, () =>
          reply(
            { message: 'API rate limit exceeded' },
            {
              status: 403,
              headers: {
                'x-ratelimit-limit': '5000',
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': '1796950800',
              },
            },
          ),
        ),
    })
    const error = await h.run('github.issues.get', input).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'RATE_LIMITED')).toBe(true)
    expect(error).toMatchObject({
      status: 403,
      details: { rateLimit: { remaining: 0, resetAt: '2026-12-11T01:00:00.000Z' } },
    })
    expect(h.service.requestsTo('GET', ISSUE)).toHaveLength(1)
  })

  it('keeps a 403 with no rate limit header an UPSTREAM error', async () => {
    const h = await harness(connector, {
      connection: installConnection,
      routes: service =>
        service.on('GET', ISSUE, () =>
          reply({ message: 'Resource not accessible by integration' }, { status: 403 }),
        ),
    })
    const error = await h.run('github.issues.get', input).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
  })
})
