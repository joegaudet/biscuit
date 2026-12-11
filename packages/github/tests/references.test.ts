import { findMentions, type RecordRef } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { githubConnector, githubReferences } from '../src/base.js'

const from: RecordRef = { connector: 'slack', type: 'message', id: 'm1' }
const connector = { id: 'github', references: githubReferences() }

function targets(text: string): string[] {
  return findMentions(from, text, [connector])
    .map(link => `${link.source} ${link.to.type} ${link.to.id}`)
    .sort()
}

describe('references', () => {
  it('finds issue and pull request URLs', () => {
    expect(targets('See https://github.com/Octocat/Hello-World/issues/1347.')).toEqual([
      'url issue octocat/hello-world#1347',
    ])
    expect(
      targets(
        '(https://github.com/octocat/Hello-World/pull/12) and http://www.github.com/a/b.js/pull/3',
      ),
    ).toEqual(['url pull_request a/b.js#3', 'url pull_request octocat/hello-world#12'])
  })

  it('finds the comment of an anchor', () => {
    expect(targets('https://github.com/octocat/Hello-World/issues/1347#issuecomment-1')).toEqual([
      'url issue_comment octocat/hello-world#issuecomment-1',
    ])
    expect(targets('https://github.com/octocat/Hello-World/pull/12#pullrequestreview-80')).toEqual([
      'url pull_request_review octocat/hello-world#12-pullrequestreview-80',
    ])
    expect(targets('https://github.com/octocat/Hello-World/pull/1/files#discussion_r10')).toEqual([
      'url pull_request_review_comment octocat/hello-world#discussion_r10',
    ])
    // An anchor that is not a comment: the pull request itself.
    expect(targets('https://github.com/octocat/Hello-World/pull/1#partial-pull-merging')).toEqual([
      'url pull_request octocat/hello-world#1',
    ])
  })

  it('gives the short form as an issue and as a pull request', () => {
    expect(targets('Fixed by octocat/Hello-World#12, I think')).toEqual([
      'key issue octocat/hello-world#12',
      'key pull_request octocat/hello-world#12',
    ])
  })

  it('does not treat a bare #123, a path or another host as a reference', () => {
    expect(targets('See #123 and issue #7')).toEqual([])
    expect(targets('src/app/main.ts#12 and https://example.com/octocat/Hello-World#12')).toEqual([])
    expect(targets('https://gitlab.com/octocat/Hello-World/issues/5')).toEqual([])
    expect(targets('https://github.com.evil.test/octocat/Hello-World/issues/5')).toEqual([])
    expect(targets('https://github.com/octocat/Hello-World/commit/abc123')).toEqual([])
  })

  it('reads the host of a GitHub Enterprise Server from the option', () => {
    const enterprise = githubConnector({ actions: [], baseUrl: 'https://github.example.com' })
    const links = findMentions(
      from,
      'https://github.example.com/a/b/issues/5 https://github.com/a/b/issues/6',
      [enterprise],
    )
    expect(links.map(link => link.to.id)).toEqual(['a/b#5'])
  })

  it('has the g flag on each pattern', () => {
    for (const reference of githubReferences()) expect(reference.pattern.global).toBe(true)
  })
})
