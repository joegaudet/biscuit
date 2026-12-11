import type { RateLimit } from '@biscuit-ts/core'
import { UNVERIFIED } from './unverified.js'

function numberOf(headers: Headers, name: string): number | undefined {
  const value = headers.get(name)
  if (value === null || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** A reset value as an ISO time. It accepts epoch milliseconds, epoch seconds and an ISO date. */
function resetTime(headers: Headers, name: string): string | undefined {
  const value = headers.get(name)
  if (value === null || value.trim() === '') return undefined
  const parsed = Number(value)
  let ms: number
  if (Number.isFinite(parsed)) ms = parsed > 100_000_000_000 ? parsed : parsed * 1000
  else ms = Date.parse(value)
  if (!Number.isFinite(ms) || ms <= 0) return undefined
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

function bucket(
  headers: Headers,
  names: { limit: string; remaining: string; reset: string },
): RateLimit | undefined {
  const limit = numberOf(headers, names.limit)
  const remaining = numberOf(headers, names.remaining)
  const resetAt = resetTime(headers, names.reset)
  if (limit === undefined && remaining === undefined && resetAt === undefined) return undefined
  return {
    ...(limit === undefined ? {} : { limit }),
    ...(remaining === undefined ? {} : { remaining }),
    ...(resetAt === undefined ? {} : { resetAt }),
  }
}

/** The part of the limit that is left, from 0 to 1. An unknown part counts as 1. */
function left(limit: RateLimit): number {
  if (limit.remaining === undefined) return 1
  if (limit.limit === undefined || limit.limit <= 0) return limit.remaining > 0 ? 1 : 0
  return limit.remaining / limit.limit
}

/**
 * Reads the rate limit of a Linear response. Linear counts requests and query complexity.
 * The result is the one of the two with the smaller part left. No header: `undefined`.
 */
export function rateLimit(response: { status: number; headers: Headers }): RateLimit | undefined {
  const { headers } = response
  const buckets = [
    bucket(headers, UNVERIFIED.rateLimitHeaders.requests),
    bucket(headers, UNVERIFIED.rateLimitHeaders.complexity),
  ].filter(value => value !== undefined)
  if (buckets.length === 0) return undefined
  return buckets.reduce((tightest, next) => (left(next) < left(tightest) ? next : tightest))
}
