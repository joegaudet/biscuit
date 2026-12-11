import { isNonEmptyString } from '@sindresorhus/is'
import type { Connection, Json } from '@biscuit-ts/core'

/** The three URLs of one GitHub: github.com, or a GitHub Enterprise Server. */
export interface GithubHosts {
  /** The site for people: `https://github.com`. */
  readonly web: string
  /** The REST API: `https://api.github.com`. */
  readonly api: string
  /** The GraphQL endpoint: `https://api.github.com/graphql`. */
  readonly graphql: string
}

const DOTCOM: GithubHosts = {
  web: 'https://github.com',
  api: 'https://api.github.com',
  graphql: 'https://api.github.com/graphql',
}

/**
 * The URLs for a base URL. `undefined` and `https://github.com` give github.com.
 * Any other value is the address of a GitHub Enterprise Server, for example
 * `https://github.example.com`: the API is at `/api/v3` and GraphQL at `/api/graphql`.
 */
export function githubHosts(baseUrl?: string): GithubHosts {
  if (!isNonEmptyString(baseUrl)) return DOTCOM
  const web = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v3$/, '')
  if (/^https:\/\/(www\.|api\.)?github\.com$/i.test(web)) return DOTCOM
  return { web, api: `${web}/api/v3`, graphql: `${web}/api/graphql` }
}

/**
 * Picks the base URL: the one stored on the connection, else the `baseUrl` setting, else the
 * option of `githubConnector`.
 */
export function hostsFor(
  fallback: string | undefined,
  settings?: Readonly<Record<string, Json>>,
  connection?: Pick<Connection, 'meta'>,
): GithubHosts {
  const stored = connection?.meta['baseUrl']
  if (isNonEmptyString(stored)) return githubHosts(stored)
  const setting = settings?.['baseUrl']
  return githubHosts(isNonEmptyString(setting) ? setting : fallback)
}
