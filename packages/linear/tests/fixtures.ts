// Fixtures for the Linear tests.
//
// SOURCE: each object here is HAND-MADE from the types of the Linear GraphQL schema
// (`schema.graphql` of @linear/sdk 104.2.0). None is a recording of the live service.
// - GraphQL objects follow the `Issue`, `Comment`, `Project`, `Team`, `User`, `Cycle`,
//   `IssueLabel` and `WorkflowState` types. With the schema file present, the fake service
//   runs each document over them, so a wrong field or a missing non-null field fails a test.
// - Webhook bodies follow `EntityWebhookPayload` and the `*WebhookPayload` data types.
//   `tests/webhooks.test.ts` checks each one against those types.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCHEMAS = process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas'
export const SCHEMA_PATH = join(SCHEMAS, 'linear', 'schema.graphql')
/** The SDL text, or `undefined` when the schema file is not on this machine. */
export const SDL: string | undefined = existsSync(SCHEMA_PATH)
  ? readFileSync(SCHEMA_PATH, 'utf8')
  : undefined

export const ORG_ID = 'org-0001'
export const WEBHOOK_SECRET = 'lin_wh_fake_signing_secret_5f2a'

const T0 = '2026-11-01T10:00:00.000Z'

export const teamEng = {
  id: 'team-eng',
  key: 'ENG',
  name: 'Engineering',
  displayName: 'Engineering',
  description: 'Builds the product.',
  color: '#5e6ad2',
  icon: 'Robot',
  visibility: 'public',
  timezone: 'America/Vancouver',
  cyclesEnabled: true,
  createdAt: T0,
  updatedAt: '2026-11-02T10:00:00.000Z',
  archivedAt: null,
  parent: null,
}
export const teamSec = {
  ...teamEng,
  id: 'team-sec',
  key: 'SEC',
  name: 'Security',
  displayName: 'Security',
  description: null,
  visibility: 'private',
  updatedAt: '2026-11-03T10:00:00.000Z',
  parent: { id: 'team-eng' },
}

export const teamOps = {
  ...teamEng,
  id: 'team-ops',
  key: 'OPS',
  name: 'Operations',
  displayName: 'Operations',
  updatedAt: '2026-11-01T12:00:00.000Z',
}

export const ada = {
  id: 'user-ada',
  name: 'Ada Lovelace',
  displayName: 'ada',
  email: 'ada@example.com',
  avatarUrl: 'https://avatars.example.com/ada.png',
  url: 'https://linear.app/acme/profiles/ada',
  description: 'Engineer',
  timezone: 'Europe/London',
  active: true,
  admin: true,
  guest: false,
  app: false,
  owner: false,
  createdAt: T0,
  updatedAt: '2026-11-04T10:00:00.000Z',
  archivedAt: null,
}
export const bot = {
  ...ada,
  id: 'user-bot',
  name: 'Release Bot',
  displayName: 'release-bot',
  email: 'bot@oauthapp.linear.app',
  avatarUrl: null,
  url: 'https://linear.app/acme/profiles/release-bot',
  description: null,
  admin: false,
  app: true,
  updatedAt: '2026-11-05T10:00:00.000Z',
}
export const grace = {
  ...ada,
  id: 'user-grace',
  name: 'Grace Hopper',
  displayName: 'grace',
  email: 'grace@example.com',
  url: 'https://linear.app/acme/profiles/grace',
  admin: false,
  updatedAt: '2026-11-06T10:00:00.000Z',
}

const state = (id: string, name: string, type: string, position: number) => ({
  id,
  name,
  type,
  color: '#bec2c8',
  description: null,
  position,
  createdAt: T0,
  updatedAt: `2026-11-0${position + 1}T10:00:00.000Z`,
  archivedAt: null,
  team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
})
export const states = {
  backlog: state('state-backlog', 'Backlog', 'backlog', 0),
  todo: state('state-todo', 'Todo', 'unstarted', 1),
  doing: state('state-doing', 'In Progress', 'started', 2),
  done: state('state-done', 'Done', 'completed', 3),
  canceled: state('state-canceled', 'Canceled', 'canceled', 4),
}

export const labelBug = {
  id: 'label-bug',
  name: 'Bug',
  color: '#eb5757',
  description: 'Something is broken.',
  isGroup: false,
  createdAt: T0,
  updatedAt: '2026-11-02T11:00:00.000Z',
  archivedAt: null,
  parent: null,
  team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
}
export const labelWorkspace = {
  ...labelBug,
  id: 'label-customer',
  name: 'Customer',
  description: null,
  updatedAt: '2026-11-03T11:00:00.000Z',
  team: null,
}
export const labelArea = {
  ...labelBug,
  id: 'label-api',
  name: 'API',
  updatedAt: '2026-11-04T11:00:00.000Z',
  parent: { id: 'label-area' },
}

const cycle = (number: number) => ({
  id: `cycle-${number}`,
  number,
  name: number === 12 ? 'Launch' : null,
  description: null,
  startsAt: `2026-11-${String(number).padStart(2, '0')}T00:00:00.000Z`,
  endsAt: `2026-11-${String(number + 14).padStart(2, '0')}T00:00:00.000Z`,
  completedAt: null,
  createdAt: T0,
  updatedAt: `2026-11-${String(number).padStart(2, '0')}T12:00:00.000Z`,
  archivedAt: null,
  team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
})
export const cycles = [cycle(12), cycle(11), cycle(10)]

const person = (user: typeof ada) => ({
  id: user.id,
  name: user.name,
  displayName: user.displayName,
  email: user.email,
  avatarUrl: user.avatarUrl,
  url: user.url,
})

export const projectApollo = {
  id: 'project-apollo',
  name: 'Apollo',
  description: 'Ship the new billing flow.',
  content:
    '## Goal\n\nReplace the old checkout. See https://linear.app/acme/issue/ENG-42/fix-login.',
  url: 'https://linear.app/acme/project/apollo-1a2b3c4d5e6f',
  slugId: '1a2b3c4d5e6f',
  priority: 2,
  health: 'onTrack',
  progress: 0.4,
  startDate: '2026-10-01',
  targetDate: '2026-12-20',
  createdAt: T0,
  updatedAt: '2026-11-20T09:00:00.000Z',
  archivedAt: null,
  startedAt: '2026-10-02T09:00:00.000Z',
  completedAt: null,
  canceledAt: null,
  trashed: null,
  status: { id: 'pstatus-started', name: 'In Progress', type: 'started', color: '#f2c94c' },
  lead: person(ada),
  teams: { nodes: [{ id: teamEng.id, key: teamEng.key, name: teamEng.name }] },
}
export const projectShared = {
  ...projectApollo,
  id: 'project-shared',
  name: 'Audit',
  description: '',
  content: null,
  url: 'https://linear.app/acme/project/audit-9f8e7d6c5b4a',
  slugId: '9f8e7d6c5b4a',
  health: null,
  updatedAt: '2026-11-19T09:00:00.000Z',
  startedAt: null,
  completedAt: '2026-11-18T09:00:00.000Z',
  status: { id: 'pstatus-done', name: 'Completed', type: 'completed', color: '#5e6ad2' },
  lead: null,
  teams: {
    nodes: [
      { id: teamSec.id, key: teamSec.key, name: teamSec.name },
      { id: teamEng.id, key: teamEng.key, name: teamEng.name },
    ],
  },
}
export const projectPlanned = {
  ...projectApollo,
  id: 'project-planned',
  name: 'Gemini',
  url: 'https://linear.app/acme/project/gemini-0a0b0c0d0e0f',
  slugId: '0a0b0c0d0e0f',
  updatedAt: '2026-11-18T09:00:00.000Z',
  status: { id: 'pstatus-planned', name: 'Planned', type: 'planned', color: '#bec2c8' },
}

export function issue(number: number, over: Record<string, unknown> = {}) {
  return {
    id: `issue-${number}`,
    identifier: `ENG-${number}`,
    number,
    title: `Fix login ${number}`,
    description: `Login fails for SSO users. Related: ENG-${number + 1}.`,
    url: `https://linear.app/acme/issue/ENG-${number}/fix-login-${number}`,
    branchName: `ada/eng-${number}-fix-login`,
    priority: 2,
    priorityLabel: 'High',
    estimate: 3,
    dueDate: '2026-12-01',
    createdAt: T0,
    updatedAt: `2026-11-${String(10 + (number % 15)).padStart(2, '0')}T08:00:00.000Z`,
    archivedAt: null,
    startedAt: '2026-11-02T08:00:00.000Z',
    completedAt: null,
    canceledAt: null,
    trashed: null,
    previousIdentifiers: [] as string[],
    state: { id: 'state-doing', name: 'In Progress', type: 'started', color: '#f2c94c' },
    team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
    assignee: person(ada),
    creator: person(grace),
    parent: null,
    project: { id: projectApollo.id, name: projectApollo.name, url: projectApollo.url },
    cycle: {
      id: 'cycle-12',
      number: 12,
      name: 'Launch',
      startsAt: '2026-11-12T00:00:00.000Z',
      endsAt: '2026-11-26T00:00:00.000Z',
    },
    labels: { nodes: [{ id: 'label-bug', name: 'Bug', color: '#eb5757' }] },
    ...over,
  }
}
/** Five issues, newest first, as Linear lists them with `orderBy: updatedAt`. */
export const issues = [
  issue(46),
  issue(45, {
    state: { id: 'state-done', name: 'Done', type: 'completed', color: '#5e6ad2' },
    completedAt: '2026-11-24T08:00:00.000Z',
  }),
  issue(44, {
    assignee: null,
    project: null,
    cycle: null,
    labels: { nodes: [] },
    description: null,
  }),
  issue(43, {
    state: { id: 'state-canceled', name: 'Canceled', type: 'canceled', color: '#95a2b3' },
    canceledAt: '2026-11-22T08:00:00.000Z',
  }),
  issue(42, {
    previousIdentifiers: ['OPS-7'],
    parent: { id: 'issue-41', identifier: 'ENG-41', title: 'Epic' },
  }),
]

export function comment(index: number, over: Record<string, unknown> = {}) {
  return {
    id: `comment-${index}`,
    body: `Looks good. See https://linear.app/acme/issue/ENG-4${index}/x for the follow-up.`,
    url: `https://linear.app/acme/issue/ENG-42/fix-login-42#comment-${index}`,
    createdAt: `2026-11-1${index}T09:00:00.000Z`,
    updatedAt: `2026-11-1${index}T09:30:00.000Z`,
    editedAt: null,
    archivedAt: null,
    resolvedAt: null,
    parentId: null,
    issueId: 'issue-42',
    projectId: null,
    projectUpdateId: null,
    initiativeUpdateId: null,
    documentContentId: null,
    user: person(ada),
    issue: {
      id: 'issue-42',
      identifier: 'ENG-42',
      title: 'Fix login 42',
      url: 'https://linear.app/acme/issue/ENG-42/fix-login-42',
      team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
    },
    ...over,
  }
}
export const comments = [
  comment(5),
  comment(4, { parentId: 'comment-1', user: person(grace) }),
  comment(3, { user: null }),
  comment(2, { issueId: null, issue: null, projectUpdateId: 'pupdate-1' }),
  comment(1),
]

export const viewer = { ...ada, organization: { id: ORG_ID, name: 'Acme', urlKey: 'acme' } }

// ───────────────────────────── Webhook bodies ─────────────────────────────

const actor = {
  id: ada.id,
  name: ada.name,
  email: ada.email,
  avatarUrl: ada.avatarUrl,
  url: ada.url,
  type: 'user',
}

/** The envelope of a data-change webhook (`EntityWebhookPayload`). */
export function envelope(
  type: string,
  action: 'create' | 'update' | 'remove',
  data: Record<string, unknown>,
  over: Record<string, unknown> = {},
) {
  return {
    action,
    actor,
    createdAt: '2026-11-25T12:00:00.000Z',
    data,
    organizationId: ORG_ID,
    type,
    url: 'https://linear.app/acme/issue/ENG-42/fix-login-42',
    webhookId: 'webhook-1',
    webhookTimestamp: Date.now(),
    ...over,
  }
}

const child = {
  id: ada.id,
  name: ada.name,
  email: ada.email,
  avatarUrl: ada.avatarUrl,
  url: ada.url,
}

/** `IssueWebhookPayload`. */
export const issueData = {
  id: 'issue-42',
  identifier: 'ENG-42',
  number: 42,
  title: 'Fix login 42',
  description: 'Login fails for SSO users. Related: ENG-43.',
  url: 'https://linear.app/acme/issue/ENG-42/fix-login-42',
  priority: 2,
  priorityLabel: 'High',
  prioritySortOrder: -100,
  sortOrder: -50,
  estimate: 3,
  dueDate: '2026-12-01',
  createdAt: T0,
  updatedAt: '2026-11-25T12:00:00.000Z',
  startedAt: '2026-11-02T08:00:00.000Z',
  previousIdentifiers: ['OPS-7'],
  reactionData: {},
  releases: [],
  subscriberIds: [ada.id],
  labelIds: ['label-bug'],
  labels: [{ id: 'label-bug', name: 'Bug', color: '#eb5757' }],
  stateId: 'state-doing',
  state: { id: 'state-doing', name: 'In Progress', type: 'started', color: '#f2c94c' },
  teamId: teamEng.id,
  team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
  assigneeId: ada.id,
  assignee: child,
  creatorId: grace.id,
  creator: { ...child, id: grace.id, name: grace.name, email: grace.email, url: grace.url },
  projectId: projectApollo.id,
  project: { id: projectApollo.id, name: projectApollo.name, url: projectApollo.url },
  cycleId: 'cycle-12',
  cycle: {
    id: 'cycle-12',
    number: 12,
    name: 'Launch',
    startsAt: '2026-11-12T00:00:00.000Z',
    endsAt: '2026-11-26T00:00:00.000Z',
  },
}

/** `CommentWebhookPayload`. It has no `url`: the envelope has it. */
export const commentData = {
  id: 'comment-9',
  body: 'Deployed. Closing https://linear.app/acme/issue/ENG-45/x too.',
  createdAt: '2026-11-25T12:00:00.000Z',
  updatedAt: '2026-11-25T12:00:00.000Z',
  reactionData: {},
  issueId: 'issue-42',
  issue: {
    id: 'issue-42',
    identifier: 'ENG-42',
    title: 'Fix login 42',
    url: 'https://linear.app/acme/issue/ENG-42/fix-login-42',
    teamId: teamEng.id,
    team: { id: teamEng.id, key: teamEng.key, name: teamEng.name },
  },
  userId: ada.id,
  user: child,
  parentId: 'comment-1',
}

/** `ProjectWebhookPayload`. */
export const projectData = {
  id: projectApollo.id,
  name: 'Apollo',
  description: 'Ship the new billing flow.',
  content: '## Goal',
  url: projectApollo.url,
  slugId: projectApollo.slugId,
  color: '#5e6ad2',
  priority: 2,
  prioritySortOrder: 0,
  sortOrder: 0,
  health: 'atRisk',
  startDate: '2026-10-01',
  targetDate: '2026-12-20',
  createdAt: T0,
  updatedAt: '2026-11-25T12:00:00.000Z',
  startedAt: '2026-10-02T09:00:00.000Z',
  statusId: 'pstatus-started',
  status: { id: 'pstatus-started', name: 'In Progress', type: 'started', color: '#f2c94c' },
  leadId: ada.id,
  lead: child,
  teamIds: [teamEng.id],
  memberIds: [ada.id],
  labelIds: [],
  completedIssueCountHistory: [],
  completedScopeHistory: [],
  inProgressScopeHistory: [],
  issueCountHistory: [],
  scopeHistory: [],
}

/** `CycleWebhookPayload`. */
export const cycleData = {
  id: 'cycle-12',
  number: 12,
  name: 'Launch',
  startsAt: '2026-11-12T00:00:00.000Z',
  endsAt: '2026-11-26T00:00:00.000Z',
  createdAt: T0,
  updatedAt: '2026-11-25T12:00:00.000Z',
  teamId: teamEng.id,
  completedIssueCountHistory: [],
  completedScopeHistory: [],
  inProgressScopeHistory: [],
  issueCountHistory: [],
  scopeHistory: [],
  uncompletedIssuesUponCloseIds: [],
}

/** `IssueLabelWebhookPayload`. */
export const labelData = {
  id: 'label-bug',
  name: 'Bug',
  color: '#eb5757',
  description: 'Something is broken.',
  isGroup: false,
  createdAt: T0,
  updatedAt: '2026-11-25T12:00:00.000Z',
  teamId: teamEng.id,
}

/** `UserWebhookPayload`. */
export const userData = {
  id: ada.id,
  name: ada.name,
  displayName: ada.displayName,
  email: ada.email,
  avatarUrl: ada.avatarUrl,
  url: ada.url,
  active: true,
  admin: true,
  app: false,
  guest: false,
  createdAt: T0,
  updatedAt: '2026-11-25T12:00:00.000Z',
}

/** The data type of the schema for each webhook `type`. */
export const WEBHOOK_DATA_TYPES: Record<string, string> = {
  Issue: 'IssueWebhookPayload',
  Comment: 'CommentWebhookPayload',
  Project: 'ProjectWebhookPayload',
  Cycle: 'CycleWebhookPayload',
  IssueLabel: 'IssueLabelWebhookPayload',
  User: 'UserWebhookPayload',
}

export const webhookData: Record<string, Record<string, unknown>> = {
  Issue: issueData,
  Comment: commentData,
  Project: projectData,
  Cycle: cycleData,
  IssueLabel: labelData,
  User: userData,
}
