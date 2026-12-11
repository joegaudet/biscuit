import { isArray, isNonEmptyString, isNumber, isPlainObject, isString } from '@sindresorhus/is'
import type { Json, MirrorRecord, NativeType, RecordRef, WorkItem } from '@biscuit-ts/core'

// The native shapes, as far as the mapping reads them. Each object is stored whole in `data`.
// The names of the fields come from the schemas `repository`, `issue`, `pull-request`,
// `pull-request-simple`, `issue-comment`, `pull-request-review`,
// `pull-request-review-comment` and `simple-user` of the GitHub OpenAPI description.

export interface GithubUser {
  readonly login: string
  readonly id?: number
  readonly name?: string | null
  readonly email?: string | null
  readonly avatar_url?: string
  readonly html_url?: string
  readonly type?: string
  readonly updated_at?: string
}

export interface GithubRepo {
  readonly id?: number
  readonly name: string
  readonly full_name: string
  readonly description?: string | null
  readonly private?: boolean
  readonly html_url?: string
  readonly default_branch?: string
  readonly updated_at?: string | null
  readonly pushed_at?: string | null
}

export interface GithubLabel {
  readonly name?: string
}

export interface GithubIssue {
  readonly number: number
  readonly title: string
  readonly body?: string | null
  readonly state: string
  readonly state_reason?: string | null
  readonly html_url?: string
  readonly repository_url?: string
  readonly user?: GithubUser | null
  readonly assignees?: readonly GithubUser[] | null
  readonly labels?: readonly (GithubLabel | string)[]
  readonly created_at?: string
  readonly updated_at?: string
  readonly closed_at?: string | null
  /** Present when the issue is a pull request. */
  readonly pull_request?: { readonly merged_at?: string | null } | null
  readonly draft?: boolean
}

export interface GithubPull extends GithubIssue {
  readonly merged?: boolean
  readonly merged_at?: string | null
  readonly base?: { readonly ref?: string; readonly repo?: GithubRepo | null }
  readonly head?: { readonly ref?: string; readonly sha?: string }
}

export interface GithubComment {
  readonly id: number
  readonly body?: string | null
  readonly html_url?: string
  /** Issue comments: the API URL of the issue. */
  readonly issue_url?: string
  /** Review comments and reviews: the API URL of the pull request. */
  readonly pull_request_url?: string
  readonly user?: GithubUser | null
  readonly created_at?: string
  readonly updated_at?: string
}

export interface GithubReview extends GithubComment {
  readonly state?: string
  readonly submitted_at?: string | null
}

export const CONNECTOR = 'github'

/** The native types of the mirror. */
export const types: readonly NativeType[] = [
  { name: 'repo', title: 'Repository', shared: 'repo' },
  { name: 'issue', title: 'Issue', shared: 'work-item' },
  { name: 'pull_request', title: 'Pull request', shared: 'work-item' },
  { name: 'issue_comment', title: 'Comment on an issue or a pull request', shared: 'message' },
  { name: 'pull_request_review', title: 'Pull request review', shared: 'message' },
  { name: 'pull_request_review_comment', title: 'Review comment on a diff', shared: 'message' },
  { name: 'user', title: 'User', shared: 'person' },
]

// ───────────────────────────── Ids ─────────────────────────────
// An id must be the same from the API, from a webhook and from a URL in some text. GitHub
// ignores case in owner, repository and login names, so the ids are in lower case.

export function repoId(fullName: string): string {
  return fullName.toLowerCase()
}

export function repoRef(fullName: string): RecordRef {
  return { connector: CONNECTOR, type: 'repo', id: repoId(fullName) }
}

/** `owner/repo#123`, in lower case. Issues and pull requests share the numbers of a repo. */
export function numberId(fullName: string, number: number | string): string {
  return `${repoId(fullName)}#${number}`
}

export function issueRef(fullName: string, number: number | string): RecordRef {
  return { connector: CONNECTOR, type: 'issue', id: numberId(fullName, number) }
}

export function pullRef(fullName: string, number: number | string): RecordRef {
  return { connector: CONNECTOR, type: 'pull_request', id: numberId(fullName, number) }
}

/** The anchor of each comment type in a GitHub URL. */
export const ANCHORS = {
  issue_comment: 'issuecomment-',
  pull_request_review: 'pullrequestreview-',
  pull_request_review_comment: 'discussion_r',
} as const

export type CommentType = keyof typeof ANCHORS

/**
 * The ref of a comment: `owner/repo#issuecomment-123` or `owner/repo#discussion_r123`, the
 * repo and the anchor of the comment URL.
 * A review is `owner/repo#12-pullrequestreview-123`, with the number of its pull request: the
 * API reads a review through its pull request only, so `fetch` needs that number.
 */
export function commentRef(
  type: CommentType,
  fullName: string,
  id: number | string,
  pullNumber?: number | string,
): RecordRef {
  if (type === 'pull_request_review') {
    if (pullNumber === undefined)
      throw new TypeError('GitHub mapping: a review ref needs its pull request number.')
    return {
      connector: CONNECTOR,
      type,
      id: `${repoId(fullName)}#${pullNumber}-${ANCHORS[type]}${id}`,
    }
  }
  return { connector: CONNECTOR, type, id: `${repoId(fullName)}#${ANCHORS[type]}${id}` }
}

export function userRef(login: string): RecordRef {
  return { connector: CONNECTOR, type: 'user', id: login.toLowerCase() }
}

/** Splits `owner/repo#rest`. */
export function parseId(id: string): { repo: string; rest: string } | undefined {
  const match = /^([^/#\s]+\/[^/#\s]+)#(.+)$/.exec(id)
  return match ? { repo: match[1]!, rest: match[2]! } : undefined
}

// ───────────────────────────── Helpers ─────────────────────────────

const API_REPO = /\/repos\/([^/]+\/[^/]+)(?:\/(?:issues|pulls)\/(\d+))?/
const WEB_ITEM = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(issues|pull)\/(\d+)/

/** `owner/repo` from an API URL such as `https://api.github.com/repos/o/r/issues/1`. */
export function repoOfApiUrl(url: string | undefined): string | undefined {
  return isString(url) ? API_REPO.exec(url)?.[1] : undefined
}

function numberOfApiUrl(url: string | undefined): string | undefined {
  return isString(url) ? API_REPO.exec(url)?.[2] : undefined
}

function need(value: string | undefined, what: string): string {
  if (!isNonEmptyString(value)) throw new TypeError(`GitHub mapping: ${what} is missing.`)
  return value
}

function text(...parts: readonly (string | null | undefined)[]): string {
  return parts.filter(isNonEmptyString).join('\n\n')
}

function author(user: GithubUser | null | undefined): { author: RecordRef } | undefined {
  return isPlainObject(user) && isNonEmptyString(user.login)
    ? { author: userRef(user.login) }
    : undefined
}

function labelNames(labels: GithubIssue['labels']): string[] {
  const names: string[] = []
  for (const label of isArray(labels) ? labels : []) {
    const name = isString(label) ? label : label?.name
    if (isNonEmptyString(name)) names.push(name)
  }
  return names
}

const json = (value: unknown): Json => value as Json

// ───────────────────────────── Records ─────────────────────────────

export function repoRecord(repo: GithubRepo): MirrorRecord {
  const updatedAt = repo.updated_at ?? repo.pushed_at
  return {
    connector: CONNECTOR,
    type: 'repo',
    id: repoId(repo.full_name),
    data: json(repo),
    title: repo.full_name,
    text: text(repo.full_name, repo.description),
    ...(repo.html_url ? { url: repo.html_url } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    scope: repo.full_name,
    shared: {
      type: 'repo',
      name: repo.name,
      fullName: repo.full_name,
      ...(isNonEmptyString(repo.description) ? { description: repo.description } : {}),
      ...(repo.private === undefined ? {} : { private: repo.private }),
      ...(repo.default_branch ? { defaultBranch: repo.default_branch } : {}),
    },
  }
}

function workItem(
  item: GithubIssue,
  repo: string,
  kind: 'issue' | 'pull-request',
  state: Pick<WorkItem, 'state' | 'stateLabel'>,
): WorkItem {
  const assignees = (item.assignees ?? []).filter(user => isNonEmptyString(user?.login))
  const labels = labelNames(item.labels)
  return {
    type: 'work-item',
    title: item.title,
    ...(isNonEmptyString(item.body) ? { body: item.body } : {}),
    key: `#${item.number}`,
    ...state,
    kind,
    ...author(item.user),
    ...(assignees.length > 0 ? { assignees: assignees.map(user => userRef(user.login)) } : {}),
    repo: repoRef(repo),
    ...(labels.length > 0 ? { labels } : {}),
    ...(item.created_at ? { createdAt: item.created_at } : {}),
    ...(item.closed_at ? { closedAt: item.closed_at } : {}),
  }
}

function itemRecord(
  type: 'issue' | 'pull_request',
  item: GithubIssue,
  repo: string,
  shared: WorkItem,
): MirrorRecord {
  return {
    connector: CONNECTOR,
    type,
    id: numberId(repo, item.number),
    data: json(item),
    title: item.title,
    text: text(item.title, item.body),
    ...(item.html_url ? { url: item.html_url } : {}),
    ...(item.updated_at ? { updatedAt: item.updated_at } : {}),
    scope: repo,
    shared,
  }
}

/** `true` when an item of the issues API is a pull request. */
export function isPullRequest(item: GithubIssue): boolean {
  return isPlainObject(item.pull_request)
}

/**
 * An issue. `repo` is the full name: give it when you know it (a webhook has it). Without it,
 * the function reads it from `repository_url`.
 * State: open → `open`. Closed as `not_planned` or `duplicate` → `cancelled`. Else `done`.
 */
export function issueRecord(issue: GithubIssue, repo?: string): MirrorRecord {
  const name = need(repo ?? repoOfApiUrl(issue.repository_url), 'the repository of the issue')
  const reason = issue.state_reason
  const state: WorkItem['state'] =
    issue.state === 'open'
      ? 'open'
      : reason === 'not_planned' || reason === 'duplicate'
        ? 'cancelled'
        : 'done'
  const stateLabel = isNonEmptyString(reason) ? `${issue.state} (${reason})` : issue.state
  return itemRecord('issue', issue, name, workItem(issue, name, 'issue', { state, stateLabel }))
}

/**
 * A pull request, from the pulls API, from a webhook, or from the issues API (an item with a
 * `pull_request` key). State: open → `open` (label `open` or `draft`). Merged → `done`.
 * Closed and not merged → `cancelled`.
 */
export function pullRecord(pull: GithubPull, repo?: string): MirrorRecord {
  const name = need(
    repo ?? pull.base?.repo?.full_name ?? repoOfApiUrl(pull.repository_url),
    'the repository of the pull request',
  )
  const merged =
    pull.merged === true ||
    isNonEmptyString(pull.merged_at) ||
    isNonEmptyString(pull.pull_request?.merged_at)
  const open = pull.state === 'open'
  const state: WorkItem['state'] = open ? 'open' : merged ? 'done' : 'cancelled'
  const stateLabel = open ? (pull.draft === true ? 'draft' : 'open') : merged ? 'merged' : 'closed'
  return itemRecord(
    'pull_request',
    pull,
    name,
    workItem(pull, name, 'pull-request', { state, stateLabel }),
  )
}

function messageRecord(
  ref: RecordRef,
  comment: GithubComment,
  repo: string,
  thread: RecordRef,
  title: string,
  sentAt: string | null | undefined,
): MirrorRecord {
  const body = comment.body ?? ''
  const updatedAt = comment.updated_at ?? sentAt
  return {
    ...ref,
    data: json(comment),
    title,
    text: body,
    ...(comment.html_url ? { url: comment.html_url } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    scope: repo,
    shared: {
      type: 'message',
      body,
      ...author(comment.user),
      thread,
      ...(sentAt ? { sentAt } : {}),
    },
  }
}

/**
 * A comment in the conversation of an issue or a pull request. The thread is that issue or
 * pull request. `html_url` says which one it is: `/pull/7#…` or `/issues/7#…`.
 */
export function issueCommentRecord(
  comment: GithubComment,
  parent?: { repo?: string; number?: number; pull?: boolean },
): MirrorRecord {
  const web = isString(comment.html_url) ? WEB_ITEM.exec(comment.html_url) : null
  const repo = need(
    parent?.repo ?? repoOfApiUrl(comment.issue_url) ?? web?.[1],
    'the repository of the comment',
  )
  const number = need(
    isNumber(parent?.number)
      ? String(parent.number)
      : (numberOfApiUrl(comment.issue_url) ?? web?.[3]),
    'the issue number of the comment',
  )
  const pull = parent?.pull ?? web?.[2] === 'pull'
  const thread = pull ? pullRef(repo, number) : issueRef(repo, number)
  return messageRecord(
    commentRef('issue_comment', repo, comment.id),
    comment,
    repo,
    thread,
    `Comment on ${repo}#${number}`,
    comment.created_at,
  )
}

function pullOf(
  comment: GithubComment,
  parent: { repo?: string; number?: number } | undefined,
): { repo: string; number: string } {
  const web = isString(comment.html_url) ? WEB_ITEM.exec(comment.html_url) : null
  return {
    repo: need(
      parent?.repo ?? repoOfApiUrl(comment.pull_request_url) ?? web?.[1],
      'the repository of the review',
    ),
    number: need(
      isNumber(parent?.number)
        ? String(parent.number)
        : (numberOfApiUrl(comment.pull_request_url) ?? web?.[3]),
      'the pull request number of the review',
    ),
  }
}

/** A review of a pull request. The thread is the pull request. The body can be empty. */
export function reviewRecord(
  review: GithubReview,
  parent?: { repo?: string; number?: number },
): MirrorRecord {
  const { repo, number } = pullOf(review, parent)
  const state = isNonEmptyString(review.state) ? ` (${review.state.toLowerCase()})` : ''
  return messageRecord(
    commentRef('pull_request_review', repo, review.id, number),
    review,
    repo,
    pullRef(repo, number),
    `Review${state} on ${repo}#${number}`,
    review.submitted_at,
  )
}

/** A line comment on the diff of a pull request. The thread is the pull request. */
export function reviewCommentRecord(
  comment: GithubComment,
  parent?: { repo?: string; number?: number },
): MirrorRecord {
  const { repo, number } = pullOf(comment, parent)
  return messageRecord(
    commentRef('pull_request_review_comment', repo, comment.id),
    comment,
    repo,
    pullRef(repo, number),
    `Review comment on ${repo}#${number}`,
    comment.created_at,
  )
}

/** A user, a bot or an organization member. It has no scope: a login is not private. */
export function userRecord(user: GithubUser): MirrorRecord {
  return {
    ...userRef(user.login),
    data: json(user),
    title: isNonEmptyString(user.name) ? `${user.name} (${user.login})` : user.login,
    text: text(user.login, user.name),
    ...(user.html_url ? { url: user.html_url } : {}),
    ...(user.updated_at ? { updatedAt: user.updated_at } : {}),
    shared: {
      type: 'person',
      name: isNonEmptyString(user.name) ? user.name : user.login,
      handle: user.login,
      ...(isNonEmptyString(user.email) ? { email: user.email } : {}),
      ...(user.avatar_url ? { avatarUrl: user.avatar_url } : {}),
      ...(user.type === undefined ? {} : { bot: user.type === 'Bot' }),
    },
  }
}
