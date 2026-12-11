import { createHmac, timingSafeEqual } from 'node:crypto'
import { isArray, isNonEmptyString, isNumber, isPlainObject, isString } from '@sindresorhus/is'
import {
  BiscuitError,
  type Change,
  type MirrorRecord,
  type WebhookRequest,
  type WebhookSpec,
} from '@biscuit-ts/core'
import {
  commentRef,
  issueCommentRecord,
  issueRecord,
  issueRef,
  pullRecord,
  repoRecord,
  repoRef,
  reviewCommentRecord,
  reviewRecord,
  userRecord,
  type GithubComment,
  type GithubIssue,
  type GithubPull,
  type GithubRepo,
  type GithubReview,
  type GithubUser,
} from './mapping.js'

type Dict = Readonly<Record<string, unknown>>

/** The events that change the mirror. Subscribe the app to these. */
export const WEBHOOK_EVENTS = [
  'issues',
  'issue_comment',
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'repository',
  'installation',
  'installation_repositories',
  'member',
] as const

function header(request: WebhookRequest, name: string): string | undefined {
  const direct = request.headers[name]
  if (isString(direct)) return direct
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() === name) return value
  }
  return undefined
}

function payloadOf(request: WebhookRequest): Dict | undefined {
  try {
    const value: unknown = JSON.parse(request.rawBody)
    return isPlainObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

function dict(value: unknown): Dict | undefined {
  return isPlainObject(value) ? value : undefined
}

/** `sha256=<hex>`: the HMAC-SHA256 of the raw body with the webhook secret. */
export function githubSignature(secret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`
}

/** The full name of the repository of an event. */
function repoName(payload: Dict): string | undefined {
  const name = dict(payload['repository'])?.['full_name']
  return isNonEmptyString(name) ? name : undefined
}

function listed(value: unknown): GithubRepo[] {
  const items: unknown[] = isArray(value) ? value : []
  return items.filter(
    (item): item is GithubRepo => isPlainObject(item) && isNonEmptyString(item['full_name']),
  )
}

function changesOf(event: string, payload: Dict): Change[] {
  const action = payload['action']
  const repo = repoName(payload)
  const upsert = (record: MirrorRecord): Change => ({ op: 'upsert', record })

  switch (event) {
    case 'issues': {
      const issue = dict(payload['issue']) as GithubIssue | undefined
      if (!issue || !repo || !isNumber(issue.number)) return []
      if (action === 'deleted') return [{ op: 'delete', ref: issueRef(repo, issue.number) }]
      if (action === 'transferred') {
        // The issue left this repository. The new one is in `changes`, when GitHub sends it.
        const changes = dict(payload['changes'])
        const moved = dict(changes?.['new_issue']) as GithubIssue | undefined
        const target = dict(changes?.['new_repository'])?.['full_name']
        return [
          { op: 'delete', ref: issueRef(repo, issue.number) },
          ...(moved && isNonEmptyString(target) ? [upsert(issueRecord(moved, target))] : []),
        ]
      }
      return [upsert(issueRecord(issue, repo))]
    }
    case 'issue_comment': {
      const comment = dict(payload['comment']) as GithubComment | undefined
      const issue = dict(payload['issue']) as GithubIssue | undefined
      if (!comment || !repo || !isNumber(comment.id)) return []
      if (action === 'deleted') {
        return [{ op: 'delete', ref: commentRef('issue_comment', repo, comment.id) }]
      }
      const parent = isNumber(issue?.number)
        ? { repo, number: issue.number, pull: isPlainObject(issue.pull_request) }
        : { repo }
      return [upsert(issueCommentRecord(comment, parent))]
    }
    case 'pull_request': {
      const pull = dict(payload['pull_request']) as GithubPull | undefined
      if (!pull || !repo || !isNumber(pull.number)) return []
      return [upsert(pullRecord(pull, repo))]
    }
    case 'pull_request_review': {
      const review = dict(payload['review']) as GithubReview | undefined
      const number = dict(payload['pull_request'])?.['number']
      if (!review || !repo || !isNumber(review.id)) return []
      return [upsert(reviewRecord(review, isNumber(number) ? { repo, number } : { repo }))]
    }
    case 'pull_request_review_comment': {
      const comment = dict(payload['comment']) as GithubComment | undefined
      const number = dict(payload['pull_request'])?.['number']
      if (!comment || !repo || !isNumber(comment.id)) return []
      if (action === 'deleted') {
        return [{ op: 'delete', ref: commentRef('pull_request_review_comment', repo, comment.id) }]
      }
      return [upsert(reviewCommentRecord(comment, isNumber(number) ? { repo, number } : { repo }))]
    }
    case 'repository': {
      const repository = dict(payload['repository']) as GithubRepo | undefined
      if (!repository || !repo) return []
      if (action === 'deleted') return [{ op: 'delete', ref: repoRef(repo) }]
      const changes: Change[] = []
      if (action === 'renamed' || action === 'transferred') {
        // The old id is the old full name. The records of its issues keep their old ids
        // until the next sync writes them again.
        const from = dict(payload['changes'])
        const oldName = dict(dict(dict(from?.['repository'])?.['name']))?.['from']
        const oldOwner = dict(dict(from?.['owner'])?.['from'])
        const ownerLogin =
          dict(oldOwner?.['user'])?.['login'] ?? dict(oldOwner?.['organization'])?.['login']
        const [owner, name] = repo.split('/') as [string, string]
        const before = `${isNonEmptyString(ownerLogin) ? ownerLogin : owner}/${
          isNonEmptyString(oldName) ? oldName : name
        }`
        if (before.toLowerCase() !== repo.toLowerCase()) {
          changes.push({ op: 'delete', ref: repoRef(before) })
        }
      }
      return [...changes, upsert(repoRecord(repository))]
    }
    case 'installation': {
      const repos = listed(payload['repositories'])
      // The list has only the name of each repository. `refetch` reads the whole record.
      if (action === 'created' || action === 'unsuspend' || action === 'new_permissions_accepted') {
        return repos.map(item => ({ op: 'refetch', ref: repoRef(item.full_name) }))
      }
      if (action === 'deleted') {
        return repos.map(item => ({ op: 'delete', ref: repoRef(item.full_name) }))
      }
      return []
    }
    case 'installation_repositories':
      return [
        ...listed(payload['repositories_added']).map((item): Change => ({
          op: 'refetch',
          ref: repoRef(item.full_name),
        })),
        ...listed(payload['repositories_removed']).map((item): Change => ({
          op: 'delete',
          ref: repoRef(item.full_name),
        })),
      ]
    case 'member': {
      const member = dict(payload['member']) as GithubUser | undefined
      // `removed` takes away access to one repository. The person can still be in others.
      if (!member || !isNonEmptyString(member.login) || action === 'removed') return []
      return [upsert(userRecord(member))]
    }
    default:
      return []
  }
}

/**
 * The webhooks of a GitHub App or of a repository.
 * - `verify`: `X-Hub-Signature-256` over the raw body, with the secret `webhookSecret`.
 *   GitHub signs no time, so there is no stale check: `deliveryId` drops a replay.
 * - `deliveryId`: `X-GitHub-Delivery`.
 * - `account`: the installation id. With no installation: the login of the repository owner.
 */
export const githubWebhooks: WebhookSpec = {
  async verify(request, context) {
    const given = header(request, 'x-hub-signature-256')
    if (!isNonEmptyString(given)) {
      throw new BiscuitError('WEBHOOK_SIGNATURE', 'The X-Hub-Signature-256 header is missing.')
    }
    const expected = Buffer.from(
      githubSignature(await context.secret('webhookSecret'), request.rawBody),
    )
    const actual = Buffer.from(given.trim())
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new BiscuitError('WEBHOOK_SIGNATURE', 'The GitHub signature does not match.')
    }
  },
  deliveryId(request) {
    const id = header(request, 'x-github-delivery')
    return isNonEmptyString(id) ? id : undefined
  },
  account(request) {
    const payload = payloadOf(request)
    if (!payload) return undefined
    const installation = dict(payload['installation'])?.['id']
    if (isNumber(installation) || isNonEmptyString(installation)) return String(installation)
    const owner = dict(dict(payload['repository'])?.['owner'])?.['login']
    if (isNonEmptyString(owner)) return owner
    const organization = dict(payload['organization'])?.['login']
    return isNonEmptyString(organization) ? organization : undefined
  },
  async changes(request) {
    const payload = payloadOf(request)
    const event = header(request, 'x-github-event')
    if (!payload || !isNonEmptyString(event)) return []
    return changesOf(event, payload)
  },
}
