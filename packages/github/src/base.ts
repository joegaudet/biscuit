import { defineConnector, type Action, type Connector } from '@biscuit-ts/core'
import { githubAuth, type GithubAuthOptions } from './auth.js'
import { graphqlActions } from './graphql.js'
import { hostsFor } from './hosts.js'
import { types } from './mapping.js'
import { githubClassify, githubRateLimit } from './rate-limit.js'
import { githubReferences } from './references.js'
import { githubSync, type GithubPollSeconds } from './sync.js'
import { githubWebhooks } from './webhooks.js'

export interface GithubOptions extends GithubAuthOptions {
  /**
   * Seconds between the polls of a sync resource, by resource name. The defaults: `repos` 3600,
   * `issues` 3600, `comments` 3600, `reviews` 3600, `users` 86400. Webhooks carry the live
   * changes, so a poll is only the safety net. Lower a value when you have no webhook.
   */
  readonly pollSeconds?: GithubPollSeconds
}

export interface GithubConnectorOptions extends GithubOptions {
  /**
   * The REST actions of the connector. `@biscuit-ts/github` gives each one. For a part, give
   * the `actions` of some `@biscuit-ts/github/actions/<group>` modules.
   */
  readonly actions: readonly Action[]
  /** `Connector.skipped`, for the parity check of the full connector. */
  readonly skipped?: Readonly<Record<string, string>>
}

/**
 * Builds the GitHub connector around a list of REST actions. It adds the two GraphQL actions,
 * the auth specs, the mirror types, the sync resources, the webhooks, the references and the
 * rate limit. Sync and webhooks do not need any REST action.
 */
export function githubConnector(options: GithubConnectorOptions): Connector {
  const { actions, skipped, pollSeconds, ...auth } = options
  return defineConnector({
    id: 'github',
    name: 'GitHub',
    description: 'Repositories, issues, pull requests, reviews and comments of GitHub.',
    // The stored base URL of the connection, else the option. `Connector.baseUrl` gets no
    // settings: `connect` copies the `baseUrl` setting to `connection.meta.baseUrl`.
    baseUrl: connection => hostsFor(auth.baseUrl, undefined, connection).api,
    auth: githubAuth(auth),
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'biscuit-github',
      // No `X-GitHub-Api-Version`: the schema file does not state its version.
    },
    actions: [...actions, ...graphqlActions(auth.baseUrl)],
    types,
    sync: githubSync({
      ...(auth.now ? { now: auth.now } : {}),
      ...(pollSeconds ? { pollSeconds } : {}),
    }),
    webhooks: githubWebhooks,
    references: githubReferences(auth.baseUrl),
    rateLimit: response => githubRateLimit(response, auth.now?.()),
    // A 403 or a 429 with `Retry-After` or `X-RateLimit-Remaining: 0` is a rate limit.
    classify: githubClassify,
    ...(skipped ? { skipped } : {}),
  })
}

export { AUTH_INDEX, appJwt, DEFAULT_SCOPES, githubAuth } from './auth.js'
export type { GithubAuthOptions } from './auth.js'
export { graphqlActions, operationTypes } from './graphql.js'
export type { GraphqlInput } from './graphql.js'
export { githubHosts } from './hosts.js'
export type { GithubHosts } from './hosts.js'
export {
  commentRef,
  isPullRequest,
  issueCommentRecord,
  issueRecord,
  issueRef,
  pullRecord,
  pullRef,
  repoRecord,
  repoRef,
  reviewCommentRecord,
  reviewRecord,
  types,
  userRecord,
  userRef,
} from './mapping.js'
export type {
  CommentType,
  GithubComment,
  GithubIssue,
  GithubLabel,
  GithubPull,
  GithubRepo,
  GithubReview,
  GithubUser,
} from './mapping.js'
export { githubClassify, githubRateLimit } from './rate-limit.js'
export { githubReferences } from './references.js'
export { DEFAULT_BACKFILL_DAYS, DEFAULT_POLL_SECONDS, githubSync } from './sync.js'
export type { GithubPollSeconds } from './sync.js'
export { githubSignature, githubWebhooks, WEBHOOK_EVENTS } from './webhooks.js'
