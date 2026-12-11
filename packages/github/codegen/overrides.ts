// The reviewed part of the GitHub actions. `run.ts` applies this file to the output of
// `@biscuit-ts/codegen`. Edit this file, then run `pnpm --filter @biscuit-ts/github run codegen`.
import type { Pagination, Risk } from '@biscuit-ts/core'
import type { RestSourceOperation } from '@biscuit-ts/codegen'

// ───────────────────────────── Skipped operations ─────────────────────────────

import { skipped } from '../src/skipped.ts'

/** Operations with no action, by parity id. `connector.skipped` holds the same map. */
export const SKIPPED = skipped

// ───────────────────────────── Risk rules for each write ─────────────────────────────

/** POST operations that change nothing. */
const READS = new Set([
  'markdown/render',
  'markdown/render-raw',
  'repos/generate-release-notes',
  'orgs/list-attestations-bulk',
  'users/list-attestations-bulk',
])

/** DELETE operations that only switch a flag back. The opposite call restores the state. */
const REVERSIBLE =
  /^(activity\/unstar-|gists\/unstar$|users\/unfollow$|users\/unblock$|orgs\/unblock-user$|issues\/unlock$|issues\/unpin-comment$|apps\/unsuspend-installation$)/

/** The name has "remove", but the call creates a token. It removes nothing. */
const NOT_DESTRUCTIVE = /^actions\/create-remove-token-for-/

/** Writes that cannot be undone, and that the name rule of codegen does not find. */
const IRREVERSIBLE =
  /^(pulls\/merge(-async)?$|repos\/merge(-upstream)?$|repos\/transfer$|repos\/rename-branch$|credentials\/revoke$|orgs\/convert-member-to-outside-collaborator$|actions\/(force-)?cancel-workflow-run$|pulls\/dismiss-review$|pull-request-stacks\/unstack$|migrations\/(start-import|update-import)$|orgs\/enable-or-disable-security-product-on-all-org-repos$|issues\/remove-|issues\/delete-)/

/**
 * The schema marks it with `triggersNotification`, but the owner of the plan set it to `write`
 * (ANS-3): a new issue is a `write`, not a `public` write.
 */
const NOT_PUBLIC = /^issues\/create$/

/** Writes that other people see: comments, reviews, reactions, releases, pages. */
const PUBLIC =
  /^(issues\/(create|update)-comment$|pulls\/(create|update)-review(-comment)?$|pulls\/create-reply-for-review-comment$|pulls\/submit-review$|repos\/(create|update)-commit-comment$|gists\/(create|update)-comment$|security-advisories\/(create|update)-repository-advisory-comment$|reactions\/create-|repos\/(create|update)-release$|repos\/(create-pages-site|create-pages-deployment|request-pages-build)$)/

/**
 * The risk of one operation. Rules, in this order:
 * 1. A GET, or a POST that changes nothing, is `read`.
 * 2. A DELETE that only switches a flag back is `write`.
 * 3. A merge, a transfer, a revoke or a cancel is `destructive`. So is each DELETE and each
 *    name with delete, remove, destroy, archive or purge (the default rule of codegen).
 * 4. A new issue is `write`.
 * 5. A comment, a review, a reaction, a release or a Pages deploy is `public`. So is each
 *    other operation that the schema marks with `x-github.triggersNotification`.
 * 6. Each other write is `write`.
 */
export function riskOf(operation: RestSourceOperation, defaultRisk: Risk): Risk {
  const id = operation.operationId ?? ''
  if (operation.method === 'GET' || READS.has(id)) return 'read'
  if (REVERSIBLE.test(id) || NOT_DESTRUCTIVE.test(id)) return 'write'
  if (IRREVERSIBLE.test(id) || defaultRisk === 'destructive') return 'destructive'
  if (NOT_PUBLIC.test(id)) return 'write'
  const github = operation.raw['x-github'] as { triggersNotification?: boolean } | undefined
  if (PUBLIC.test(id) || github?.triggersNotification === true) return 'public'
  return 'write'
}

// ───────────────────────────── Pagination ─────────────────────────────

const CURSOR_PARAMS = new Set(['before', 'after', 'cursor'])

/**
 * Lists with `before`, `after` or `cursor` state no pagination in the schema. GitHub sends
 * the next page in the `Link` header for them (GitHub docs; not checked against the service).
 */
export function paginationOf(
  operation: RestSourceOperation,
  detected: Pagination | undefined,
): Pagination | undefined {
  if (detected || operation.method !== 'GET') return detected
  const parameters = (operation.raw['parameters'] ?? []) as { name?: string; $ref?: string }[]
  const names = parameters.map(parameter =>
    (parameter.name ?? parameter.$ref?.split('/').at(-1))?.replaceAll('_', '-'),
  )
  const cursor = names.some(
    name => name !== undefined && CURSOR_PARAMS.has(name.split('-').at(-1)!),
  )
  return cursor && names.includes('per-page') ? { style: 'link-header' } : undefined
}

// ───────────────────────────── Reviewed actions ─────────────────────────────

export interface Override {
  readonly title: string
  readonly description: string
  /** Checked by a person. It must agree with `riskOf`, or state why not. */
  readonly risk: Risk
  readonly pagination?: Pagination
}

const PAGE: Pagination = { style: 'page', pageParam: 'page', sizeParam: 'per_page' }

/**
 * The actions that an agent uses most. A person read each one against the schema.
 * Each gets `generated: false`. `run.ts` fails when a name here is not in the schema.
 */
export const OVERRIDES: Readonly<Record<string, Override>> = {
  // Issues
  'github.issues.listForRepo': {
    title: 'List the issues of a repository',
    description:
      'Lists issues of one repository, newest first. The list also holds pull requests: an ' +
      'item with a `pull_request` key is a pull request. Filter with `state` (open, closed, ' +
      'all), `labels` (comma separated), `assignee`, `creator` and `since` (ISO 8601 time). ' +
      'Use `per_page` (100 at most) and `page`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.issues.get': {
    title: 'Get an issue',
    description:
      'Reads one issue by `owner`, `repo` and `issue_number`. Also works for the number of a ' +
      'pull request: the result then has a `pull_request` key. It has no comments: use ' +
      '`github.issues.listComments`.',
    risk: 'read',
  },
  'github.issues.create': {
    title: 'Create an issue',
    description:
      'Opens a new issue in a repository. `title` is required. `body` is Markdown. `labels` ' +
      'and `assignees` need push access and are dropped without it. People who watch the ' +
      'repository get a notification.',
    risk: 'write',
  },
  'github.issues.update': {
    title: 'Update an issue',
    description:
      'Changes the title, body, labels, assignees or milestone of an issue. Set `state` to ' +
      '`closed` or `open` to close or reopen it, with `state_reason` (`completed`, ' +
      '`not_planned`, `duplicate`, `reopened`). `labels` and `assignees` replace the whole list.',
    risk: 'write',
  },
  'github.issues.listComments': {
    title: 'List the comments of an issue or a pull request',
    description:
      'Lists the conversation comments of one issue or pull request, oldest first. For the ' +
      'line comments of a pull request review, use `github.pulls.listReviewComments`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.issues.createComment': {
    title: 'Comment on an issue or a pull request',
    description:
      'Adds a comment to the conversation of an issue or a pull request. `issue_number` is ' +
      'the issue number or the pull request number. `body` is Markdown. Everyone who can see ' +
      'the issue sees the comment, and subscribers get a notification.',
    risk: 'public',
  },
  'github.issues.updateComment': {
    title: 'Edit a comment on an issue or a pull request',
    description:
      'Replaces the body of one conversation comment. `comment_id` is the number at the end ' +
      'of the comment URL (`#issuecomment-<id>`).',
    risk: 'public',
  },
  'github.issues.deleteComment': {
    title: 'Delete a comment on an issue or a pull request',
    description: 'Deletes one conversation comment. This cannot be undone.',
    risk: 'destructive',
  },
  'github.issues.addLabels': {
    title: 'Add labels to an issue or a pull request',
    description:
      'Adds labels and keeps the labels that the issue already has. `labels` is a list of ' +
      'label names. A name that the repository does not have becomes a new label.',
    risk: 'write',
  },
  'github.issues.removeLabel': {
    title: 'Remove one label from an issue or a pull request',
    description: 'Removes the label `name` from the issue. The label stays in the repository.',
    risk: 'destructive',
  },
  'github.issues.addAssignees': {
    title: 'Assign people to an issue or a pull request',
    description:
      'Adds up to 10 assignees by login and keeps the current ones. A login with no push ' +
      'access is dropped without an error.',
    risk: 'write',
  },
  'github.issues.listForAuthenticatedUser': {
    title: 'List the issues of the connected user',
    description:
      'Lists issues and pull requests in each repository the user can see. The default ' +
      '`filter` is `assigned`: use `created`, `mentioned`, `subscribed` or `all` for more. ' +
      'Needs a user connection.',
    risk: 'read',
    pagination: PAGE,
  },

  // Pull requests
  'github.pulls.list': {
    title: 'List the pull requests of a repository',
    description:
      'Lists pull requests of one repository. Filter with `state` (open, closed, all), ' +
      '`head` (`user:branch`) and `base` (a branch name). `sort` is created, updated, ' +
      'popularity or long-running. A merged pull request has `merged_at`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.pulls.get': {
    title: 'Get a pull request',
    description:
      'Reads one pull request with its branches, the merge state (`merged`, `mergeable`, ' +
      '`mergeable_state`), `draft`, and the counts of commits, changed files and comments.',
    risk: 'read',
  },
  'github.pulls.create': {
    title: 'Open a pull request',
    description:
      'Opens a pull request from the branch `head` into the branch `base`. For a fork, ' +
      'write `head` as `user:branch`. Give `title`, or `issue` to turn an issue into a pull ' +
      'request. `draft: true` opens a draft. Watchers get a notification.',
    risk: 'public',
  },
  'github.pulls.update': {
    title: 'Update a pull request',
    description:
      'Changes the title, the body or the base branch. Set `state` to `closed` or `open` to ' +
      'close or reopen it. To merge, use `github.pulls.merge`.',
    risk: 'write',
  },
  'github.pulls.merge': {
    title: 'Merge a pull request',
    description:
      'Merges a pull request into its base branch. `merge_method` is `merge`, `squash` or ' +
      '`rebase`. Pass `sha` (the head commit) so the merge fails when the branch moved. ' +
      'A merge cannot be undone.',
    risk: 'destructive',
  },
  'github.pulls.listFiles': {
    title: 'List the changed files of a pull request',
    description:
      'Lists the files that a pull request changes, with the status, the line counts and ' +
      'the `patch` text of each. 3,000 files at most.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.pulls.listReviews': {
    title: 'List the reviews of a pull request',
    description:
      'Lists the reviews, oldest first. `state` of a review is `APPROVED`, ' +
      '`CHANGES_REQUESTED`, `COMMENTED`, `DISMISSED` or `PENDING`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.pulls.createReview': {
    title: 'Review a pull request',
    description:
      'Creates a review. `event` is `APPROVE`, `REQUEST_CHANGES` or `COMMENT`. With no ' +
      '`event` the review stays pending and only its author sees it. `body` is needed for ' +
      '`REQUEST_CHANGES` and `COMMENT`. `comments` adds line comments (`path`, `line`, `body`).',
    risk: 'public',
  },
  'github.pulls.listReviewComments': {
    title: 'List the review comments of a pull request',
    description:
      'Lists the line comments that reviews left on the diff of one pull request. Each has ' +
      '`path`, `line`, `body` and `in_reply_to_id` for a reply.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.pulls.createReplyForReviewComment': {
    title: 'Reply to a review comment',
    description:
      'Adds a reply to a line comment of a review. `comment_id` must be a top-level review ' +
      'comment: a reply to a reply is not possible.',
    risk: 'public',
  },
  'github.pulls.requestReviewers': {
    title: 'Request reviewers for a pull request',
    description:
      'Asks users (`reviewers`, by login) or teams (`team_reviewers`, by slug) for a ' +
      'review. Each one gets a notification.',
    risk: 'public',
  },

  // Repositories and code
  'github.repos.get': {
    title: 'Get a repository',
    description:
      'Reads one repository: description, default branch, visibility, the fork parent and ' +
      'the permissions of the connection.',
    risk: 'read',
  },
  'github.repos.listForAuthenticatedUser': {
    title: 'List the repositories of the connected user',
    description:
      'Lists the repositories that the user owns, works on or reaches through an ' +
      'organization. Needs a user connection. For an app install, use ' +
      '`github.apps.listReposAccessibleToInstallation`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.repos.listForOrg': {
    title: 'List the repositories of an organization',
    description: 'Lists the repositories of the organization `org` that the connection can see.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.apps.listReposAccessibleToInstallation': {
    title: 'List the repositories of the app install',
    description:
      'Lists the repositories that the app install can reach, under `repositories`. Needs ' +
      'an install connection.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.repos.getContent': {
    title: 'Read a file or a folder of a repository',
    description:
      'Reads `path` at `ref` (a branch, a tag or a commit; default: the default branch). A ' +
      'file gives `content` in base64 and `sha`. A folder gives a list of entries. A file ' +
      'larger than 1 MB has no `content`.',
    risk: 'read',
  },
  'github.repos.createOrUpdateFileContents': {
    title: 'Create or change a file with a commit',
    description:
      'Writes one file and makes a commit on `branch` (default: the default branch). ' +
      '`content` is the new file in base64. To change a file that exists, pass its current ' +
      'blob `sha`. `message` is the commit message.',
    risk: 'write',
  },
  'github.repos.listCommits': {
    title: 'List the commits of a repository',
    description:
      'Lists commits, newest first. Filter with `sha` (a branch or a start commit), `path`, ' +
      '`author`, `since` and `until`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.repos.getCommit': {
    title: 'Get a commit',
    description:
      'Reads one commit by `ref` (a SHA, a branch or a tag), with its message, its author ' +
      'and the changed files with their patches.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.repos.listBranches': {
    title: 'List the branches of a repository',
    description: 'Lists the branches with the head commit of each. `protected` filters the list.',
    risk: 'read',
    pagination: PAGE,
  },

  // Search
  'github.search.issuesAndPullRequests': {
    title: 'Search issues and pull requests',
    description:
      'Searches issues and pull requests in each repository the connection can see. `q` ' +
      'uses the GitHub search syntax: `repo:owner/name`, `is:pr`, `is:open`, ' +
      '`author:login`, `label:bug`. The result has `total_count` and `items`. 1,000 results ' +
      'at most. The search API has its own low rate limit.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.search.code': {
    title: 'Search code',
    description:
      'Searches file contents on the default branch of repositories. `q` needs a term and ' +
      'takes `repo:`, `org:`, `path:` and `language:`. The limit is 10 requests each minute.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.search.repos': {
    title: 'Search repositories',
    description:
      'Searches repositories by name, description, topics and README. `q` takes `org:`, ' +
      '`user:`, `language:` and `topic:`.',
    risk: 'read',
    pagination: PAGE,
  },

  // People
  'github.users.getAuthenticated': {
    title: 'Get the connected user',
    description:
      'Reads the profile of the user of the connection. Needs a user connection: an app ' +
      'install has no user.',
    risk: 'read',
  },
  'github.users.getByUsername': {
    title: 'Get a user by login',
    description: 'Reads the public profile of the user or the organization `username`.',
    risk: 'read',
  },
  'github.orgs.listMembers': {
    title: 'List the members of an organization',
    description:
      'Lists the members of `org`. A connection that is not a member of the organization ' +
      'gets the public members only.',
    risk: 'read',
    pagination: PAGE,
  },

  // CI
  'github.actions.listWorkflowRunsForRepo': {
    title: 'List the workflow runs of a repository',
    description:
      'Lists GitHub Actions runs, newest first, under `workflow_runs`. Filter with ' +
      '`branch`, `event`, `status` (for example `failure`, `in_progress`) and `head_sha`.',
    risk: 'read',
    pagination: PAGE,
  },
  'github.checks.listForRef': {
    title: 'List the check runs of a commit',
    description:
      'Lists the check runs for `ref` (a SHA, a branch or a tag), under `check_runs`. Use ' +
      'it to see if CI passed for a pull request head.',
    risk: 'read',
    pagination: PAGE,
  },
}
