import { findMentions } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { notion, pageIdOfUrl, rateLimit } from '../src/index.js'
import { DOC_ID, TASK_ID } from './fixtures.js'

const plain = TASK_ID.replaceAll('-', '')
const page = (id: string) => ({ connector: 'notion', type: 'page', id })

describe('references', () => {
  it('finds the page id in each URL form', () => {
    for (const url of [
      `https://www.notion.so/acme/Ship-the-connector-${plain}`,
      `https://www.notion.so/Ship-the-connector-${plain}`,
      `https://www.notion.so/${plain}`,
      `https://notion.so/${plain}`,
      `https://notion.so/${TASK_ID}`,
      `http://www.notion.so/acme/${plain.toUpperCase()}?pvs=4#${DOC_ID.replaceAll('-', '')}`,
      `https://www.notion.so/acme/${DOC_ID.replaceAll('-', '')}?v=0123456789abcdef0123456789abcdef&p=${plain}&pm=s`,
    ]) {
      expect(pageIdOfUrl(url), url).toBe(TASK_ID)
    }
  })

  it('skips a URL with no id', () => {
    for (const url of [
      'https://www.notion.so/help/guides',
      'https://www.notion.so/login',
      `https://www.notion.so/x${plain}`,
      `https://www.notion.so/${plain.slice(0, 31)}`,
      'https://www.notion.so/',
    ]) {
      expect(pageIdOfUrl(url), url).toBeUndefined()
    }
  })

  it('links a text to the pages that it names', () => {
    const from = { connector: 'slack', type: 'message', id: 'm1' }
    const text =
      `Plan: https://www.notion.so/acme/Launch-plan-${DOC_ID.replaceAll('-', '')}. ` +
      `Task (https://notion.so/${TASK_ID}), not https://example.test/${plain} ` +
      'and not https://www.notion.so/pricing'
    const links = findMentions(from, text, [notion])
    expect(links.map(link => link.to)).toEqual([page(DOC_ID), page(TASK_ID)])
    expect(links.every(link => link.source === 'url' && link.relation === 'mentions')).toBe(true)
  })
})

describe('rate limit', () => {
  const now = () => new Date('2026-12-11T00:00:00.000Z')
  const response = (status: number, headers: Record<string, string> = {}) => ({
    status,
    headers: new Headers(headers),
  })

  it('reads Retry-After of a 429, in seconds or as a date', () => {
    expect(rateLimit(response(429, { 'retry-after': '3' }), now)).toEqual({
      remaining: 0,
      resetAt: '2026-12-11T00:00:03.000Z',
    })
    expect(
      rateLimit(response(429, { 'Retry-After': 'Fri, 11 Dec 2026 00:01:00 GMT' }), now),
    ).toEqual({
      remaining: 0,
      resetAt: '2026-12-11T00:01:00.000Z',
    })
    expect(rateLimit(response(429), now)).toEqual({ remaining: 0 })
    expect(rateLimit(response(429, { 'retry-after': 'soon' }), now)).toEqual({ remaining: 0 })
  })

  it('gives nothing for another status: Notion sends no rate-limit headers', () => {
    expect(rateLimit(response(200, { 'retry-after': '3' }), now)).toBeUndefined()
    expect(notion.rateLimit!(response(200))).toBeUndefined()
    expect(notion.rateLimit!(response(429, { 'retry-after': '1' }))).toMatchObject({ remaining: 0 })
  })
})
