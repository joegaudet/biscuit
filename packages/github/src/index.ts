import { actionsFrom, type Connector } from '@biscuit-ts/core'
import { operations } from './.generated/index.js'
import { githubConnector, type GithubAuthOptions } from './base.js'
import { skipped } from './skipped.js'

/**
 * The full GitHub connector for another host or other scopes: each REST action of the schema,
 * and all of `githubConnector`. `baseUrl` is the address of a GitHub Enterprise Server.
 */
export function createGithub(options: GithubAuthOptions = {}): Connector {
  return githubConnector({ ...options, actions: actionsFrom(operations), skipped })
}

/** The GitHub connector for github.com, with each REST action of the schema. */
export const github: Connector = createGithub()

export * from './base.js'
export { groups, operations } from './.generated/index.js'
export type * from './.generated/types.js'
export { skipped } from './skipped.js'
