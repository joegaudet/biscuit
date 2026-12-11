import { findMentions } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { createLinear, issueKeyReference, issueUrlReference, linear } from '../src/index.js'

const issue = (id: string) => ({ connector: 'linear', type: 'issue', id })

function resolveAll(reference: typeof issueUrlReference, text: string): string[] {
  const pattern = new RegExp(reference.pattern.source, reference.pattern.flags)
  const out: string[] = []
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const ref = reference.resolve(match)
    if (ref) out.push(ref.id)
  }
  return out
}

describe('issue URLs', () => {
  it.each([
    ['https://linear.app/acme/issue/ENG-42/fix-login', ['ENG-42']],
    ['https://linear.app/acme/issue/ENG-42', ['ENG-42']],
    ['see (https://linear.app/acme/issue/ENG-42/fix-login), thanks', ['ENG-42']],
    ['<https://linear.app/my-team_1/issue/A1B-7/x#comment-9f>', ['A1B-7']],
    ['https://linear.app/acme/issue/eng-42/fix', ['ENG-42']],
    [
      'http://linear.app/acme/issue/ENG-1/a and https://linear.app/acme/issue/OPS-2/b',
      ['ENG-1', 'OPS-2'],
    ],
  ])('finds %s', (text, expected) => {
    expect(resolveAll(issueUrlReference, text)).toEqual(expected)
  })

  it.each([
    'https://linear.app/acme/project/apollo-1a2b3c',
    'https://linear.app/acme/issue/ENG-0/x',
    'https://linear.app/acme/issue/ENG-42abc',
    'https://linear.app/acme/issue/42/x',
    'https://example.com/acme/issue/ENG-42/x',
    'https://linear.app.evil.test/acme/issue/ENG-42/x',
    'https://notlinear.app/acme/issue/ENG-42',
  ])('skips %s', text => {
    expect(resolveAll(issueUrlReference, text)).toEqual([])
  })

  it('takes the whole URL as the match, so the link has the source `url`', () => {
    const links = findMentions(
      { connector: 'slack', type: 'message', id: 'm-1' },
      'Done in https://linear.app/acme/issue/ENG-42/fix-login.',
      [linear],
    )
    expect(links).toEqual([
      {
        from: { connector: 'slack', type: 'message', id: 'm-1' },
        to: issue('ENG-42'),
        relation: 'mentions',
        source: 'url',
      },
    ])
  })
})

describe('bare keys', () => {
  const reference = issueKeyReference(['ENG', 'ops'])

  it('finds a key of a known team', () => {
    expect(resolveAll(reference, 'Fixes ENG-42, OPS-7 and (ENG-1).')).toEqual([
      'ENG-42',
      'OPS-7',
      'ENG-1',
    ])
  })

  it.each([
    'UTF-8 and SHA-256 and COVID-19',
    'eng-42 in lower case',
    'XENG-42',
    'ENG-42a',
    'ENG-042',
    'ENG-42-rc1',
    'pre-ENG-42',
    'path/ENG-42',
    'v1.ENG-42',
  ])('skips %s', text => {
    expect(resolveAll(reference, text)).toEqual([])
  })

  it('is off in the default connector and on with `teamKeys`', () => {
    const from = { connector: 'github', type: 'pull_request', id: 'a/b#1' }
    expect(findMentions(from, 'Fixes ENG-42', [linear])).toEqual([])
    expect(linear.references).toHaveLength(1)
    const withKeys = createLinear({ teamKeys: ['ENG'] })
    expect(findMentions(from, 'Fixes ENG-42', [withKeys])).toEqual([
      { from, to: issue('ENG-42'), relation: 'mentions', source: 'key' },
    ])
    // A key in a URL gives one link, and the URL wins.
    expect(
      findMentions(from, 'https://linear.app/acme/issue/ENG-42/eng-42-fix ENG-42', [withKeys]),
    ).toEqual([{ from, to: issue('ENG-42'), relation: 'mentions', source: 'url' }])
  })
})
