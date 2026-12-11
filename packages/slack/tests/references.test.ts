import { findMentions } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { references, slack } from '../src/index.js'

function refs(text: string): string[] {
  const out: string[] = []
  for (const reference of references) {
    const pattern = new RegExp(reference.pattern.source, reference.pattern.flags)
    for (const match of text.matchAll(pattern)) {
      const ref = reference.resolve(match as RegExpExecArray)
      if (ref) out.push(`${ref.type}:${ref.id}`)
    }
  }
  return out
}

describe('references', () => {
  it('finds a message permalink', () => {
    expect(refs('see https://acme.slack.com/archives/C0GENERAL/p1765411200000100.')).toEqual([
      'message:C0GENERAL:1765411200.000100',
    ])
  })

  it('finds a permalink of a reply, with thread_ts', () => {
    const url =
      'https://acme.slack.com/archives/C0GENERAL/p1765411260000200?thread_ts=1765411200.000100&cid=C0GENERAL'
    expect(refs(`(${url})`)).toEqual(['message:C0GENERAL:1765411260.000200'])
  })

  it('finds channel links, DMs and the web client link', () => {
    expect(refs('https://acme.slack.com/archives/C0GENERAL')).toEqual(['channel:C0GENERAL'])
    expect(refs('https://acme.slack.com/archives/D0ADA/p1765410000000100')).toEqual([
      'message:D0ADA:1765410000.000100',
    ])
    expect(refs('https://app.slack.com/client/T0ACME/C0DEV')).toEqual(['channel:C0DEV'])
  })

  it('finds mrkdwn mentions of a channel and a user', () => {
    expect(refs('ask <@U0ADA> in <#C0DEV|dev-private> or <#C0GENERAL>')).toEqual([
      'channel:C0DEV',
      'channel:C0GENERAL',
      'user:U0ADA',
    ])
  })

  it('ignores other hosts and plain words', () => {
    expect(refs('https://example.com/archives/C0GENERAL/p1765411200000100')).toEqual([])
    expect(refs('https://slack.com/archives/C0GENERAL')).toEqual([])
    expect(refs('C0GENERAL U0ADA @U0ADA #general')).toEqual([])
  })

  it('works in the link pass of core, from the text of another record', () => {
    const from = { connector: 'github', type: 'issue', id: '1' }
    const links = findMentions(
      from,
      'Discussed in https://acme.slack.com/archives/C0GENERAL/p1765411200000100?thread_ts=1765411200.000100',
      [slack],
    )
    expect(links).toEqual([
      {
        from,
        to: { connector: 'slack', type: 'message', id: 'C0GENERAL:1765411200.000100' },
        relation: 'mentions',
        source: 'url',
      },
    ])
  })
})
