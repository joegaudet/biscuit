import { describe, expect, it } from 'vitest'
import {
  issueCommentRecord,
  issueRecord,
  pullRecord,
  repoRecord,
  reviewCommentRecord,
  reviewRecord,
  userRecord,
  type GithubComment,
  type GithubIssue,
  type GithubPull,
  type GithubRepo,
  type GithubReview,
  type GithubUser,
} from '../src/base.js'
import { body } from './helpers.js'

// Each input is an example of the GitHub OpenAPI description (tests/fixtures/api).
describe('mapping', () => {
  it('maps a repository to a repo', () => {
    const record = repoRecord(body<GithubRepo>('api/repos.get'))
    expect(record).toMatchObject({
      connector: 'github',
      type: 'repo',
      id: 'octocat/hello-world',
      title: 'octocat/Hello-World',
      url: 'https://github.com/octocat/Hello-World',
      scope: 'octocat/Hello-World',
      shared: {
        type: 'repo',
        name: 'Hello-World',
        fullName: 'octocat/Hello-World',
        private: false,
      },
    })
    expect(record.updatedAt).toBe('2011-01-26T19:14:43Z')
    expect(record.text).toContain('This your first repo!')
  })

  it('maps an issue to a work item of kind issue', () => {
    const { pull_request: _pull, ...issue } = body<GithubIssue>('api/issues.get')
    const record = issueRecord(issue)
    expect(record).toMatchObject({
      type: 'issue',
      id: 'octocat/hello-world#1347',
      title: 'Found a bug',
      url: 'https://github.com/octocat/Hello-World/issues/1347',
      updatedAt: '2011-04-22T13:33:48Z',
      scope: 'octocat/Hello-World',
      shared: {
        type: 'work-item',
        kind: 'issue',
        key: '#1347',
        state: 'open',
        title: 'Found a bug',
        author: { connector: 'github', type: 'user', id: 'octocat' },
        assignees: [{ connector: 'github', type: 'user', id: 'octocat' }],
        repo: { connector: 'github', type: 'repo', id: 'octocat/hello-world' },
        labels: ['bug'],
        createdAt: '2011-04-22T13:33:48Z',
      },
    })
    expect(record.text).toBe("Found a bug\n\nI'm having a problem with this.")
  })

  it('maps the state of an issue', () => {
    const issue = body<GithubIssue>('api/issues.get')
    const state = (change: Partial<GithubIssue>): unknown => {
      const shared = issueRecord({ ...issue, ...change }).shared
      return shared?.type === 'work-item' ? [shared.state, shared.stateLabel] : undefined
    }
    expect(state({ state: 'closed', state_reason: 'completed' })).toEqual([
      'done',
      'closed (completed)',
    ])
    expect(state({ state: 'closed', state_reason: 'not_planned' })).toEqual([
      'cancelled',
      'closed (not_planned)',
    ])
    expect(state({ state: 'closed', state_reason: 'duplicate' })).toEqual([
      'cancelled',
      'closed (duplicate)',
    ])
    expect(state({ state: 'closed', state_reason: null })).toEqual(['done', 'closed'])
    expect(state({ state: 'open', state_reason: 'reopened' })).toEqual(['open', 'open (reopened)'])
  })

  it('maps a pull request to a work item of kind pull-request', () => {
    const pull = body<GithubPull>('api/pulls.get')
    const record = pullRecord(pull)
    expect(record).toMatchObject({
      type: 'pull_request',
      id: 'octocat/hello-world#1347',
      title: 'Amazing new feature',
      url: 'https://github.com/octocat/Hello-World/pull/1347',
      scope: 'octocat/Hello-World',
      shared: {
        type: 'work-item',
        kind: 'pull-request',
        key: '#1347',
        state: 'open',
        stateLabel: 'open',
      },
    })
    const label = (change: Partial<GithubPull>): unknown => {
      const shared = pullRecord({ ...pull, ...change }).shared
      return shared?.type === 'work-item' ? [shared.state, shared.stateLabel] : undefined
    }
    expect(label({ draft: true })).toEqual(['open', 'draft'])
    expect(label({ state: 'closed', merged: true })).toEqual(['done', 'merged'])
    expect(label({ state: 'closed', merged: false, merged_at: null })).toEqual([
      'cancelled',
      'closed',
    ])
  })

  it('maps a pull request from the issues API and from the list of pulls', () => {
    const [fromIssues] = body<GithubIssue[]>('api/issues.list')
    expect(pullRecord(fromIssues!)).toMatchObject({
      type: 'pull_request',
      id: 'octocat/hello-world#1347',
    })
    const [simple] = body<GithubPull[]>('api/pulls.list')
    // The list example is open and has `merged_at`. Closed with `merged_at` is merged.
    expect(pullRecord({ ...simple!, state: 'closed' }).shared).toMatchObject({
      state: 'done',
      stateLabel: 'merged',
    })
  })

  it('maps an issue comment to a message in the thread of its issue', () => {
    const record = issueCommentRecord(body<GithubComment>('api/issue-comments.get'))
    expect(record).toMatchObject({
      type: 'issue_comment',
      id: 'octocat/hello-world#issuecomment-1',
      title: 'Comment on octocat/Hello-World#1347',
      text: 'Me too',
      url: 'https://github.com/octocat/Hello-World/issues/1347#issuecomment-1',
      updatedAt: '2011-04-14T16:00:49Z',
      scope: 'octocat/Hello-World',
      shared: {
        type: 'message',
        body: 'Me too',
        author: { connector: 'github', type: 'user', id: 'octocat' },
        thread: { connector: 'github', type: 'issue', id: 'octocat/hello-world#1347' },
        sentAt: '2011-04-14T16:00:49Z',
      },
    })
  })

  it('puts a comment on a pull request in the thread of the pull request', () => {
    const comment = {
      ...body<GithubComment>('api/issue-comments.get'),
      html_url: 'https://github.com/octocat/Hello-World/pull/1347#issuecomment-1',
    }
    expect(issueCommentRecord(comment).shared).toMatchObject({
      thread: { type: 'pull_request', id: 'octocat/hello-world#1347' },
    })
    expect(
      issueCommentRecord(comment, { repo: 'octocat/Hello-World', number: 1347, pull: false })
        .shared,
    ).toMatchObject({ thread: { type: 'issue' } })
  })

  it('maps a review and a review comment to messages in the thread of the pull request', () => {
    const review = reviewRecord(body<GithubReview>('api/reviews.get'))
    expect(review).toMatchObject({
      type: 'pull_request_review',
      id: 'octocat/hello-world#12-pullrequestreview-80',
      title: 'Review (changes_requested) on octocat/Hello-World#12',
      text: 'This is close to perfect! Please address the suggested inline change.',
      scope: 'octocat/Hello-World',
      shared: {
        type: 'message',
        thread: { connector: 'github', type: 'pull_request', id: 'octocat/hello-world#12' },
        sentAt: '2019-11-17T17:43:43Z',
      },
    })
    const comment = reviewCommentRecord(body<GithubComment>('api/review-comments.get'))
    expect(comment).toMatchObject({
      type: 'pull_request_review_comment',
      id: 'octocat/hello-world#discussion_r10',
      text: 'Great stuff!',
      shared: { type: 'message', thread: { type: 'pull_request', id: 'octocat/hello-world#1' } },
    })
  })

  it('maps a user to a person', () => {
    expect(userRecord(body<GithubUser>('api/user.get'))).toMatchObject({
      type: 'user',
      id: 'octocat',
      title: 'monalisa octocat (octocat)',
      url: 'https://github.com/octocat',
      shared: {
        type: 'person',
        name: 'monalisa octocat',
        handle: 'octocat',
        email: 'octocat@github.com',
        bot: false,
      },
    })
    const [simple] = body<GithubUser[]>('api/orgs.members')
    const record = userRecord({ ...simple!, type: 'Bot' })
    expect(record.shared).toMatchObject({ name: 'octocat', bot: true })
    expect(record.scope).toBeUndefined()
  })

  it('fails with a clear error when the repository is not known', () => {
    expect(() => issueRecord({ number: 1, title: 'x', state: 'open' })).toThrow(
      /repository of the issue/,
    )
  })
})
