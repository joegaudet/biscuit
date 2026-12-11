import { defineConnector, type Connector } from '@biscuit-ts/core'
import { AUTH_INDEX, githubAuth, githubRateLimit } from '@biscuit-ts/github/base'
import { kilnActions } from './actions.js'
import { skipped } from './capabilities.js'
import { hostsOf } from './load.js'
import { types } from './mapping.js'
import { kilnReferences } from './references.js'
import { kilnSync } from './sync.js'

export interface KilnOptions {
  /** The address of a GitHub Enterprise Server. Default: github.com. */
  readonly baseUrl?: string
  /** The scopes of the user grant, for an OAuth app. Default: the scopes of the GitHub connector. */
  readonly scopes?: readonly string[]
  /** The address of the Kiln PWA. Default: https://ember-workbench.dev/kiln/app/. */
  readonly appUrl?: string
  /** For tests. Default: the system clock. */
  readonly now?: () => Date
}

/**
 * Builds the Kiln connector.
 *
 * Kiln has no data API: the app calls api.github.com with the token of a GitHub user. So a
 * connection of this connector is a GitHub grant of a person, and the base URL is the GitHub
 * API. The two auth specs are the ones of `@biscuit-ts/github`: the OAuth grant and the pasted
 * token. The install spec is left out: the lists of Kiln search with `author:@me` and
 * `review-requested:@me`, and an installation is not a person.
 */
export function createKiln(options: KilnOptions = {}): Connector {
  const { appUrl, ...github } = options
  const auth = githubAuth(github)
  const shared = {
    ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    ...(appUrl === undefined ? {} : { appUrl }),
  }
  return defineConnector({
    id: 'kiln',
    name: 'Kiln',
    description:
      'Stacks of GitHub pull requests, and their links to the plan, as Kiln shows them. ' +
      'It reads GitHub. It has no writes.',
    baseUrl: connection => hostsOf(options.baseUrl, undefined, connection).api,
    auth: [auth[AUTH_INDEX.oauth]!, auth[AUTH_INDEX.token]!],
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'biscuit-kiln' },
    actions: kilnActions(shared),
    types,
    sync: kilnSync(shared),
    references: kilnReferences(appUrl),
    rateLimit: response => githubRateLimit(response, options.now?.()),
    skipped,
  })
}

/** The indexes of `kiln.auth`, for `connections.start(…, { authIndex })`. */
export const KILN_AUTH_INDEX = { oauth: 0, token: 1 } as const

/** The Kiln connector for github.com and the hosted Kiln PWA. */
export const kiln: Connector = createKiln()
