import { describe, expect, it } from 'vitest'
import {
  commentRecord,
  cycleRecord,
  issueChanges,
  issueRecord,
  issueState,
  labelRecord,
  linear,
  projectRecord,
  projectState,
  teamRecord,
  toComment,
  toCycle,
  toIssue,
  toLabel,
  toProject,
  toTeam,
  toUser,
  toWorkflowState,
  userRecord,
  workflowStateRecord,
} from '../src/index.js'
import {
  ada,
  bot,
  commentData,
  comments,
  cycleData,
  cycles,
  issue,
  issueData,
  labelBug,
  labelData,
  labelWorkspace,
  projectApollo,
  projectData,
  projectPlanned,
  projectShared,
  states,
  teamSec,
  userData,
} from './fixtures.js'

describe('issue → work-item', () => {
  it('maps the workflow state type onto the shared state', () => {
    expect(issueState('triage')).toBe('open')
    expect(issueState('backlog')).toBe('open')
    expect(issueState('unstarted')).toBe('open')
    expect(issueState('started')).toBe('in-progress')
    expect(issueState('completed')).toBe('done')
    expect(issueState('canceled')).toBe('cancelled')
    expect(issueState(undefined)).toBe('open')
  })

  it('makes the record of a GraphQL issue', () => {
    const record = issueRecord(toIssue(issue(42, { previousIdentifiers: ['OPS-7'] })))
    expect(record).toMatchObject({
      connector: 'linear',
      type: 'issue',
      id: 'ENG-42',
      title: 'Fix login 42',
      url: 'https://linear.app/acme/issue/ENG-42/fix-login-42',
      updatedAt: '2026-11-22T08:00:00.000Z',
      scope: 'team-eng',
      shared: {
        type: 'work-item',
        kind: 'issue',
        key: 'ENG-42',
        title: 'Fix login 42',
        state: 'in-progress',
        stateLabel: 'In Progress',
        author: { connector: 'linear', type: 'user', id: 'user-grace' },
        assignees: [{ connector: 'linear', type: 'user', id: 'user-ada' }],
        labels: ['Bug'],
        createdAt: '2026-11-01T10:00:00.000Z',
      },
    })
    expect(record.text).toBe('ENG-42 Fix login 42\n\nLogin fails for SSO users. Related: ENG-43.')
    expect(record.deleted).toBeUndefined()
    expect(record.data).toMatchObject({
      id: 'issue-42',
      identifier: 'ENG-42',
      team: { id: 'team-eng', key: 'ENG', name: 'Engineering' },
      state: { id: 'state-doing', type: 'started' },
      labels: [{ id: 'label-bug', name: 'Bug', color: '#eb5757' }],
      project: { id: 'project-apollo', name: 'Apollo' },
      cycle: { id: 'cycle-12', number: 12 },
    })
  })

  it('gives the same record for the webhook shape and the GraphQL shape', () => {
    const fromGraphql = toIssue(
      issue(42, { previousIdentifiers: ['OPS-7'], updatedAt: issueData.updatedAt }),
    )
    const fromWebhook = toIssue(issueData)
    expect(fromWebhook).toEqual(fromGraphql)
    expect(issueRecord(fromWebhook)).toEqual(issueRecord(fromGraphql))
  })

  it('reads the ids of a webhook issue with no child objects', () => {
    const { team: _team, assignee: _assignee, state: _state, ...flat } = issueData
    const read = toIssue(flat)
    expect(read.team).toEqual({ id: 'team-eng' })
    expect(read.assignee).toEqual({ id: 'user-ada' })
    expect(read.state).toEqual({ id: 'state-doing' })
    expect(issueRecord(read).scope).toBe('team-eng')
    expect(issueRecord(read).shared).toMatchObject({ state: 'open' })
  })

  it('closes a done or cancelled issue and hides a trashed one', () => {
    const done = issueRecord(
      toIssue(issue(1, { state: states.done, completedAt: '2026-11-24T08:00:00.000Z' })),
    )
    expect(done.shared).toMatchObject({ state: 'done', closedAt: '2026-11-24T08:00:00.000Z' })
    const cancelled = issueRecord(
      toIssue(issue(2, { state: states.canceled, canceledAt: '2026-11-23T08:00:00.000Z' })),
    )
    expect(cancelled.shared).toMatchObject({
      state: 'cancelled',
      closedAt: '2026-11-23T08:00:00.000Z',
    })
    expect(issueRecord(toIssue(issue(3, { trashed: true }))).deleted).toBe(true)
  })

  it('deletes the record of each earlier identifier', () => {
    expect(issueChanges(toIssue(issue(42, { previousIdentifiers: ['OPS-7', 'ENG-42'] })))).toEqual([
      { op: 'upsert', record: expect.objectContaining({ id: 'ENG-42' }) },
      { op: 'delete', ref: { connector: 'linear', type: 'issue', id: 'OPS-7' } },
    ])
  })

  it('refuses an object with no id', () => {
    expect(() => toIssue({ title: 'x' })).toThrow(/no id/)
    expect(() => toIssue(null)).toThrow(/no id/)
  })
})

describe('comment → message', () => {
  it('makes the record with the issue as the thread', () => {
    const record = commentRecord(toComment(comments[1]))
    expect(record).toMatchObject({
      type: 'comment',
      id: 'comment-4',
      title: 'Comment on ENG-42',
      url: 'https://linear.app/acme/issue/ENG-42/fix-login-42#comment-4',
      updatedAt: '2026-11-14T09:30:00.000Z',
      scope: 'team-eng',
      shared: {
        type: 'message',
        author: { connector: 'linear', type: 'user', id: 'user-grace' },
        thread: { connector: 'linear', type: 'issue', id: 'ENG-42' },
        sentAt: '2026-11-14T09:00:00.000Z',
      },
    })
    expect(record.text).toContain('Looks good.')
    expect(record.data).toMatchObject({ parentId: 'comment-1' })
  })

  it('takes the URL of a webhook comment from the envelope', () => {
    const record = commentRecord(toComment(commentData, 'https://linear.app/acme/issue/ENG-42/x#c'))
    expect(record.url).toBe('https://linear.app/acme/issue/ENG-42/x#c')
    expect(record.scope).toBe('team-eng')
    expect(record.shared).toMatchObject({
      thread: { type: 'issue', id: 'ENG-42' },
      author: { type: 'user', id: 'user-ada' },
    })
  })

  it('gives a comment with no issue no thread and no scope', () => {
    const record = commentRecord(toComment(comments[3]))
    expect(record.scope).toBeUndefined()
    expect(record.shared).toEqual({
      type: 'message',
      body: comments[3]?.body,
      author: { connector: 'linear', type: 'user', id: 'user-ada' },
      sentAt: '2026-11-12T09:00:00.000Z',
    })
    expect(record.data).toMatchObject({ projectUpdateId: 'pupdate-1' })
  })
})

describe('project → work-item of kind project', () => {
  it('maps the status type onto the shared state', () => {
    expect(projectState('backlog')).toBe('open')
    expect(projectState('planned')).toBe('open')
    expect(projectState('paused')).toBe('open')
    expect(projectState('started')).toBe('in-progress')
    expect(projectState('completed')).toBe('done')
    expect(projectState('canceled')).toBe('cancelled')
  })

  it('makes the record of a project of one team', () => {
    const record = projectRecord(toProject(projectApollo))
    expect(record).toMatchObject({
      type: 'project',
      id: 'project-apollo',
      title: 'Apollo',
      url: projectApollo.url,
      scope: 'team-eng',
      shared: {
        type: 'work-item',
        kind: 'project',
        title: 'Apollo',
        state: 'in-progress',
        stateLabel: 'In Progress',
        assignees: [{ connector: 'linear', type: 'user', id: 'user-ada' }],
      },
    })
    expect(record.text).toContain('Ship the new billing flow.')
    expect(record.text).toContain('## Goal')
    expect((record.shared as { key?: string }).key).toBeUndefined()
  })

  it('gives a project of two teams a scope that no single team opens', () => {
    const record = projectRecord(toProject(projectShared))
    expect(record.scope).toBe('team-eng,team-sec')
    expect(record.shared).toMatchObject({ state: 'done', closedAt: '2026-11-18T09:00:00.000Z' })
    expect(projectRecord(toProject(projectPlanned)).shared).toMatchObject({ state: 'open' })
  })

  it('gives the same record for the webhook shape and the GraphQL shape', () => {
    const fromGraphql = toProject({
      ...projectApollo,
      content: projectData.content,
      health: projectData.health,
      updatedAt: projectData.updatedAt,
    })
    expect(toProject(projectData)).toEqual(fromGraphql)
  })
})

describe('the other types', () => {
  it('maps a user onto a person', () => {
    expect(userRecord(toUser(ada))).toMatchObject({
      type: 'user',
      id: 'user-ada',
      title: 'Ada Lovelace',
      scope: 'workspace',
      url: 'https://linear.app/acme/profiles/ada',
      shared: {
        type: 'person',
        name: 'Ada Lovelace',
        handle: 'ada',
        email: 'ada@example.com',
        avatarUrl: 'https://avatars.example.com/ada.png',
        bot: false,
      },
    })
    expect(userRecord(toUser(bot)).shared).toMatchObject({ bot: true })
    expect(userRecord(toUser(userData)).shared).toEqual(userRecord(toUser(ada)).shared)
  })

  it('scopes a team, a cycle and a workflow state by the team', () => {
    expect(teamRecord(toTeam(teamSec))).toMatchObject({
      type: 'team',
      id: 'team-sec',
      title: 'Security',
      scope: 'team-sec',
      data: { key: 'SEC', visibility: 'private', parentId: 'team-eng' },
    })
    expect(cycleRecord(toCycle(cycles[0]))).toMatchObject({
      type: 'cycle',
      title: 'Launch',
      scope: 'team-eng',
    })
    expect(cycleRecord(toCycle(cycles[1])).title).toBe('Cycle 11')
    expect(cycleRecord(toCycle(cycleData))).toMatchObject({ scope: 'team-eng', title: 'Launch' })
    expect(workflowStateRecord(toWorkflowState(states.doing))).toMatchObject({
      type: 'workflow_state',
      title: 'In Progress',
      scope: 'team-eng',
      data: { type: 'started', teamId: 'team-eng' },
    })
  })

  it('scopes a label by its team, or by the workspace', () => {
    expect(labelRecord(toLabel(labelBug))).toMatchObject({ type: 'issue_label', scope: 'team-eng' })
    expect(labelRecord(toLabel(labelWorkspace)).scope).toBe('workspace')
    expect(labelRecord(toLabel(labelData)).scope).toBe('team-eng')
  })

  it('lists each native type with its shared type', () => {
    expect(Object.fromEntries(linear.types.map(type => [type.name, type.shared]))).toEqual({
      issue: 'work-item',
      comment: 'message',
      project: 'work-item',
      team: undefined,
      user: 'person',
      cycle: undefined,
      issue_label: undefined,
      workflow_state: undefined,
    })
  })

  it('makes records that are plain JSON', () => {
    for (const record of [
      issueRecord(toIssue(issue(44, { assignee: null, description: null }))),
      commentRecord(toComment(comments[2])),
      projectRecord(toProject(projectShared)),
    ]) {
      expect(JSON.parse(JSON.stringify(record))).toEqual(record)
    }
  })
})
