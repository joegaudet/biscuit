import type { Pagination, Risk } from '@biscuit-ts/core'
import { DOCUMENTS } from './documents.js'

// The reviewed part of the actions. Two things are here:
// 1. `riskOf`: the risk of EACH mutation, by rule. Codegen gives a first guess from the name.
// 2. `overrides`: the actions that a person checked by hand. Each gets `generated: false`.

// ───────────────────────────── Risk rules ─────────────────────────────

/**
 * `public`: other people see it or get a notice, or it leaves the workspace.
 * A comment, a status update, a reaction, an agent post, an invite email, a message to Linear.
 */
const PUBLIC: readonly RegExp[] = [
  /^comment(Create|Update)$/,
  /^(project|initiative)Update(Create|Update)$/,
  /^reactionCreate$/,
  /^agentActivityCreate$/,
  /^agentSessionCreateOn(Comment|Issue)$/,
  /^attachmentSyncToSlack$/,
  /^releaseNoteCreate$/,
  /^organizationInvite(Create|Update)$/,
  /^resendOrganizationInvite(ByEmail)?$/,
  /^contactCreate$/,
  /^(issue|document)Share$/,
  /^documentUpdate(General|Workspace)Access$/,
]

/** `destructive` with no delete word in the name: it ends access, or it cannot be undone. */
const DESTRUCTIVE: readonly RegExp[] = [
  /^logout/,
  /^userRevoke/,
  /^userSuspend$/,
  /^userUnlinkFromIdentityProvider$/,
  /^userExternalUserDisconnect$/,
  /Rotate/,
  /^customerMerge$/,
  /^customerUnsync$/,
  /^jiraProjectBatchMigrate$/,
  /^organizationStartTrial/,
  /^(issue|project)ExternalSyncDisable$/,
  /^integrationGitlabUpdateToken$/,
]

/** A delete word in the name, but the change is small and easy to undo. */
const NOT_DESTRUCTIVE: readonly RegExp[] = [
  // The opposite action puts the label back.
  /^(issue|project|initiative)RemoveLabel$/,
  // It stops a delete of the workspace.
  /^organizationCancelDelete$/,
  // The inbox of the caller. `notificationUnarchive` undoes it.
  /^notificationArchive(All)?$/,
]

/**
 * The risk of a mutation, from its field name and the risk that codegen gave.
 * Codegen says `destructive` for a name with delete, remove, destroy, archive or purge.
 */
export function riskOf(field: string, generated: Risk): Risk {
  if (generated === 'read') return 'read'
  if (PUBLIC.some(rule => rule.test(field))) return 'public'
  if (DESTRUCTIVE.some(rule => rule.test(field))) return 'destructive'
  if (NOT_DESTRUCTIVE.some(rule => rule.test(field))) return 'write'
  return generated
}

// ───────────────────────────── Reviewed actions ─────────────────────────────

export interface Override {
  readonly title: string
  readonly description: string
  /** The reviewed risk. It must agree with `riskOf`: a test checks it. */
  readonly risk: Risk
  /**
   * A hand-made document. The input keeps only the variables that it declares, and the
   * generated output schema is dropped.
   */
  readonly document?: string
  readonly pagination?: Pagination
}

const RELAY: Pagination = {
  style: 'cursor',
  cursorParam: 'after',
  nextPath: 'pageInfo.endCursor',
  itemsPath: 'nodes',
  hasMorePath: 'pageInfo.hasNextPage',
}

const PAGING =
  'Page with `first` (50 by default, 250 at most) and `after`: pass `pageInfo.endCursor` of the last page while `pageInfo.hasNextPage` is true.'

export const overrides: Readonly<Record<string, Override>> = {
  // ── Issues ──
  'linear.issues.list': {
    title: 'List issues',
    description:
      'Lists issues, newest first. Each issue has its state, team, assignee, creator, labels, project and cycle. ' +
      'Narrow the list with `filter`, for example `{ "team": { "key": { "eq": "ENG" } } }`, ' +
      '`{ "assignee": { "isMe": { "eq": true } } }`, `{ "state": { "type": { "eq": "started" } } }` or ' +
      '`{ "updatedAt": { "gt": "2026-01-01T00:00:00Z" } }`. Set `orderBy` to `updatedAt` for the last changed first. ' +
      'Archived issues are left out unless `includeArchived` is true. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.issues,
    pagination: RELAY,
  },
  'linear.issue.get': {
    title: 'Get an issue',
    description:
      'Reads one issue by its UUID or by its key such as `ENG-42`. Returns the title, the description (Markdown), ' +
      'the state, team, assignee, creator, labels, project, cycle and parent. Read the comments with `linear.comments.list`.',
    risk: 'read',
    document: DOCUMENTS.issue,
  },
  'linear.searchIssues.get': {
    title: 'Search issues',
    description:
      'Searches issues by text: `term` is keywords or a question. Results are in order of relevance. ' +
      'Set `includeComments` to search the comments too, `teamId` for one team, and `filter` to narrow as in `linear.issues.list`. ' +
      'Linear allows about 30 searches each minute. For an exact filter with no text, use `linear.issues.list`. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.searchIssues,
    pagination: RELAY,
  },
  'linear.issue.create': {
    title: 'Create an issue',
    description:
      'Creates an issue. `input.teamId` and `input.title` are needed. `input.description` is Markdown. ' +
      'Optional: `assigneeId`, `stateId` (see `linear.workflowStates.list`), `labelIds`, `priority` (0 none, 1 urgent, 2 high, 3 medium, 4 low), ' +
      '`projectId`, `cycleId`, `parentId`, `dueDate`. The team sets the first state when you give none. ' +
      'Each member of the team can see the issue, and Linear can notify the assignee. Returns the new issue with its key.',
    risk: 'write',
    document: DOCUMENTS.issueCreate,
  },
  'linear.issue.update': {
    title: 'Update an issue',
    description:
      'Changes an issue. `id` is the UUID or the key such as `ENG-42`. `input` holds only the fields to change. ' +
      'To change the status, set `input.stateId` to a workflow state of the team of the issue (see `linear.workflowStates.list`). ' +
      'To assign, set `input.assigneeId`; `null` removes the assignee. `input.labelIds` replaces all labels: ' +
      'use `addedLabelIds` and `removedLabelIds` to change some. Returns the issue after the change.',
    risk: 'write',
    document: DOCUMENTS.issueUpdate,
  },
  'linear.issue.archive': {
    title: 'Archive an issue',
    description:
      'Archives an issue and its sub-issues. Lists leave archived issues out. `linear.issue.unarchive` brings it back. ' +
      'With `trash: true` the issue goes to the trash, and Linear deletes it after 30 days.',
    risk: 'destructive',
  },
  'linear.issue.unarchive': {
    title: 'Restore an archived issue',
    description: 'Brings an archived or trashed issue back. `id` is the UUID or the key.',
    risk: 'write',
  },
  'linear.issue.delete': {
    title: 'Delete an issue',
    description:
      'Moves an issue and its sub-issues to the trash. Linear deletes them for good after 30 days. ' +
      '`permanentlyDelete: true` deletes at once and cannot be undone. Prefer `linear.issue.archive`.',
    risk: 'destructive',
  },
  'linear.issue.addLabel': {
    title: 'Add a label to an issue',
    description:
      'Adds one label to an issue and keeps the other labels. `id` is the issue (UUID or key). ' +
      '`labelId` is a label of the team or of the workspace (see `linear.issueLabels.list`).',
    risk: 'write',
  },
  'linear.issue.removeLabel': {
    title: 'Remove a label from an issue',
    description:
      'Removes one label from an issue and keeps the other labels. `linear.issue.addLabel` puts it back.',
    risk: 'write',
  },
  'linear.issueRelation.create': {
    title: 'Relate two issues',
    description:
      'Links two issues. `input.issueId` and `input.relatedIssueId` are the issues, and `input.type` is ' +
      '`blocks`, `duplicate`, `related` or `similar`. Take care: `duplicate` also closes the first issue as a duplicate. ' +
      'Do not set `overrideCreatedAt`.',
    risk: 'write',
  },
  'linear.attachment.linkURL': {
    title: 'Link a URL to an issue',
    description:
      'Attaches a URL to an issue, for example a pull request, a design or a document. `issueId` is the UUID or the key. ' +
      'Linear shows richer details for a service that the workspace has connected. `title` names the link.',
    risk: 'write',
  },

  // ── Comments ──
  'linear.comments.list': {
    title: 'List comments',
    description:
      'Lists comments, newest first. For the comments of one issue, set `filter` to ' +
      '`{ "issue": { "id": { "eq": "<issue UUID>" } } }`. Each comment has its Markdown body, its author and its issue. ' +
      'A reply has `parentId`: the first comment of its thread. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.comments,
    pagination: RELAY,
  },
  'linear.comment.get': {
    title: 'Get a comment',
    description:
      'Reads one comment. Give `id` (the UUID), or `hash` (the comment hash of a Linear comment URL). Give one of the two.',
    risk: 'read',
    document: DOCUMENTS.comment,
  },
  'linear.comment.create': {
    title: 'Comment on an issue',
    description:
      'Posts a comment. Other people see it, and Linear notifies the subscribers of the issue. ' +
      'Set `input.issueId` (UUID or key) and `input.body` (Markdown; `@name` mentions a user). ' +
      'To reply in a thread, also set `input.parentId` to the first comment of the thread. ' +
      'For a project update or a document, set `projectUpdateId` or `documentContentId` in place of `issueId`.',
    risk: 'public',
    document: DOCUMENTS.commentCreate,
  },
  'linear.comment.update': {
    title: 'Edit a comment',
    description:
      'Replaces the Markdown body of a comment: set `input.body`. Other people see the new text and an "edited" mark.',
    risk: 'public',
    document: DOCUMENTS.commentUpdate,
  },
  'linear.comment.delete': {
    title: 'Delete a comment',
    description:
      'Deletes a comment. When it is the first comment of a thread, the replies go too. This cannot be undone.',
    risk: 'destructive',
  },
  'linear.comment.resolve': {
    title: 'Resolve a comment thread',
    description:
      'Marks a thread as resolved. `id` is the first comment of the thread. `resolvingCommentId` can name the reply that solved it.',
    risk: 'write',
  },
  'linear.comment.unresolve': {
    title: 'Reopen a comment thread',
    description: 'Opens a resolved thread again. `id` is the first comment of the thread.',
    risk: 'write',
  },
  'linear.reaction.create': {
    title: 'React with an emoji',
    description:
      'Adds an emoji reaction as you. Other people see it. Set `input.emoji` (a name such as `+1`) and one target: ' +
      '`issueId`, `commentId`, `projectUpdateId` or `initiativeUpdateId`.',
    risk: 'public',
  },

  // ── Projects ──
  'linear.projects.list': {
    title: 'List projects',
    description:
      'Lists projects, newest first, with the status, the lead, the dates and the teams of each. ' +
      'Narrow with `filter`, for example `{ "name": { "containsIgnoreCase": "billing" } }` or ' +
      '`{ "status": { "type": { "eq": "started" } } }`. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.projects,
    pagination: RELAY,
  },
  'linear.project.get': {
    title: 'Get a project',
    description:
      'Reads one project by its UUID, or by the slug id at the end of its URL. Returns the description, the content (Markdown), ' +
      'the status, the lead, the dates, the progress (0 to 1) and the teams. For its issues, use `linear.issues.list` with ' +
      '`{ "project": { "id": { "eq": "<project UUID>" } } }`.',
    risk: 'read',
    document: DOCUMENTS.project,
  },
  'linear.project.create': {
    title: 'Create a project',
    description:
      'Creates a project. `input.name` and `input.teamIds` (one team or more) are needed. Optional: `description` (one line), ' +
      '`content` (Markdown), `leadId`, `statusId`, `startDate`, `targetDate`, `priority`. Returns the new project.',
    risk: 'write',
    document: DOCUMENTS.projectCreate,
  },
  'linear.project.update': {
    title: 'Update a project',
    description:
      'Changes a project. `input` holds only the fields to change. To change the status, set `input.statusId` ' +
      '(the statuses are in `projectStatuses` of the workspace). To post news about the project, use `linear.project.updateCreate`.',
    risk: 'write',
    document: DOCUMENTS.projectUpdate,
  },
  'linear.project.updateCreate': {
    title: 'Post a project status update',
    description:
      'Publishes a status update on a project, with you as the author. Other people see it, and Linear can send it to subscribers and to Slack. ' +
      'Set `input.projectId`, `input.body` (Markdown) and `input.health`: `onTrack`, `atRisk` or `offTrack`.',
    risk: 'public',
    document: DOCUMENTS.projectUpdateCreate,
  },
  'linear.project.archive': {
    title: 'Archive a project (deprecated)',
    description:
      'Linear deprecated this mutation. Use `linear.project.delete`: it moves the project to the trash, and `linear.project.unarchive` restores it.',
    risk: 'destructive',
  },
  'linear.project.delete': {
    title: 'Delete a project',
    description:
      'Moves a project to the trash. Lists leave it out. `linear.project.unarchive` restores it while it is in the trash.',
    risk: 'destructive',
  },

  // ── Teams, people, states, labels, cycles ──
  'linear.teams.list': {
    title: 'List teams',
    description:
      'Lists the teams that you can see, with the key (the `ENG` of `ENG-42`), the name and the visibility. ' +
      'Most writes need a team id from here. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.teams,
    pagination: RELAY,
  },
  'linear.team.get': {
    title: 'Get a team',
    description:
      'Reads one team by its UUID: the key, the name, the visibility and the parent team.',
    risk: 'read',
    document: DOCUMENTS.team,
  },
  'linear.users.list': {
    title: 'List users',
    description:
      'Lists the people of the workspace with name, display name and email. Use it to find the id of an assignee. ' +
      'Narrow with `filter`, for example `{ "email": { "eq": "ada@example.com" } }` or `{ "name": { "containsIgnoreCase": "ada" } }`. ' +
      'Set `includeDisabled` for suspended users too. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.users,
    pagination: RELAY,
  },
  'linear.user.get': {
    title: 'Get a user',
    description:
      'Reads one user by UUID: the name, the display name, the email and the roles. For the account of the token, use `linear.viewer.get`.',
    risk: 'read',
    document: DOCUMENTS.user,
  },
  'linear.viewer.get': {
    title: 'Get the current user',
    description:
      'Reads the account that makes the call, and its workspace. For an app install (`actor=app`), it is the account of the app.',
    risk: 'read',
    document: DOCUMENTS.viewer,
  },
  'linear.organization.get': {
    title: 'Get the workspace',
    description:
      'Reads the workspace: its id, its name and its URL key (the `acme` of `linear.app/acme`).',
    risk: 'read',
    document: DOCUMENTS.organization,
  },
  'linear.workflowStates.list': {
    title: 'List workflow states',
    description:
      'Lists the states that an issue can have. Each team has its own states. Each state has a `type`: ' +
      '`triage`, `backlog`, `unstarted`, `started`, `completed` or `canceled`. For one team, set `filter` to ' +
      '`{ "team": { "id": { "eq": "<team UUID>" } } }`. Pass the id of a state as `stateId` to `linear.issue.update`. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.workflowStates,
    pagination: RELAY,
  },
  'linear.workflowState.get': {
    title: 'Get a workflow state',
    description: 'Reads one workflow state by UUID: its name, its type and its team.',
    risk: 'read',
    document: DOCUMENTS.workflowState,
  },
  'linear.issueLabels.list': {
    title: 'List issue labels',
    description:
      'Lists the labels for issues. A label with no team belongs to the workspace, and each team can use it. ' +
      'Narrow with `filter`, for example `{ "name": { "eqIgnoreCase": "bug" } }`. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.issueLabels,
    pagination: RELAY,
  },
  'linear.issueLabel.get': {
    title: 'Get an issue label',
    description:
      'Reads one issue label by UUID: the name, the color, the parent label and the team.',
    risk: 'read',
    document: DOCUMENTS.issueLabel,
  },
  'linear.issueLabel.create': {
    title: 'Create an issue label',
    description:
      'Creates a label. Set `input.name`. With `input.teamId` the label belongs to that team. With no team it belongs to the workspace. ' +
      '`input.color` is a hex color such as `#eb5757`.',
    risk: 'write',
  },
  'linear.cycles.list': {
    title: 'List cycles',
    description:
      'Lists cycles (sprints), newest first, with number, name, start and end. For the current cycle of a team, set `filter` to ' +
      '`{ "team": { "id": { "eq": "<team UUID>" } }, "isActive": { "eq": true } }`. ' +
      PAGING,
    risk: 'read',
    document: DOCUMENTS.cycles,
    pagination: RELAY,
  },
  'linear.cycle.get': {
    title: 'Get a cycle',
    description: 'Reads one cycle by UUID: its number, its name, its dates and its team.',
    risk: 'read',
    document: DOCUMENTS.cycle,
  },
  'linear.rateLimitStatus.get': {
    title: 'Get the rate limit',
    description:
      'Reads how much of the request limit and of the complexity limit is left for this token. The call itself counts.',
    risk: 'read',
  },
}
