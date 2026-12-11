/**
 * UNVERIFIED FACTS ABOUT LINEAR. Read this file first when something fails on the live service.
 *
 * Each value here comes from the Linear documentation as people remember it. No one checked it
 * against the live service or against a downloaded file. Each other part of the connector reads
 * these values from here, so one edit fixes a wrong fact.
 *
 * Verified facts are NOT here: the GraphQL schema (`schema.graphql` of @linear/sdk 104.2.0), the
 * webhook signature (`packages/sdk/src/webhooks/client.ts` of linear/linear) and `actor=app`
 * (named in the schema description of `Query.viewer`).
 */
export const UNVERIFIED = {
  /** The OAuth 2 page where a person approves the app. */
  authorizeUrl: 'https://linear.app/oauth/authorize',
  /** The OAuth 2 token URL. The exchange is a form POST with the client id and secret in the body. */
  tokenUrl: 'https://api.linear.app/oauth/token',
  /** All scopes that the docs name. */
  knownScopes: ['read', 'write', 'issues:create', 'comments:create', 'admin'],
  /** The scopes that the connector asks for. */
  defaultScopes: ['read', 'write'],
  /**
   * The docs say that the `scope` parameter is a list with commas. The OAuth specs pass this
   * value as `OAuth2Spec.scopeSeparator`, and core joins the scope list with it.
   */
  scopeSeparator: ',',
  /** The authorize parameter that makes the token act as the app, not as the person. */
  appActorParam: { actor: 'app' },
  /**
   * A personal API key goes in `Authorization` with no `Bearer` word. An OAuth token needs
   * `Bearer`. The prefixes tell the two apart when the connection does not.
   */
  apiKeyPrefix: 'lin_api_',
  oauthTokenPrefix: 'lin_oauth_',
  /** Rate-limit response headers. `reset` is a UTC epoch time in milliseconds. */
  rateLimitHeaders: {
    requests: {
      limit: 'x-ratelimit-requests-limit',
      remaining: 'x-ratelimit-requests-remaining',
      reset: 'x-ratelimit-requests-reset',
    },
    complexity: {
      limit: 'x-ratelimit-complexity-limit',
      remaining: 'x-ratelimit-complexity-remaining',
      reset: 'x-ratelimit-complexity-reset',
    },
  },
  /**
   * A spent rate limit: HTTP 400 (not 429), with a GraphQL error whose `extensions.code` is
   * this value. `classify` reads both.
   */
  rateLimited: { status: 400, code: 'RATELIMITED' },
  /** Webhook headers other than `linear-signature` (that one is verified). */
  deliveryHeader: 'linear-delivery',
  eventHeader: 'linear-event',
  /** The `action` values of a data-change webhook. */
  webhookActions: { create: 'create', update: 'update', remove: 'remove' },
  /** The `type` values of the workflow states. `triage` and `duplicate` are less sure. */
  stateTypes: ['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled', 'duplicate'],
  /** The text of the GraphQL error for a record that is gone or hidden (`Entity not found`). */
  notFoundMessage: /not found|could not find/i,
  /** The host of the web app, for issue URLs: `https://linear.app/<workspace>/issue/<KEY>-<n>/<slug>`. */
  webHost: 'linear.app',
} as const
