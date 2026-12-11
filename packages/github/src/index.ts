import { actionsFrom, BiscuitError, type Connector } from '@biscuit-ts/core'
import { operations } from './.generated/index.js'
import { githubConnector, type GithubOptions } from './base.js'
import { inDefaultSet, optIn } from './opt-in.js'
import { skipped } from './skipped.js'

export interface CreateGithubOptions extends GithubOptions {
  /**
   * The opt-in actions to add, by name. Each one returns a secret, so the default set has
   * none of them. `optIn` (the export) lists the names. Another name throws.
   */
  readonly optIn?: readonly string[]
}

/**
 * The full GitHub connector for another host or other scopes: each REST action of the schema
 * but the opt-in ones, and all of `githubConnector`. `baseUrl` is the address of a GitHub
 * Enterprise Server.
 */
export function createGithub(options: CreateGithubOptions = {}): Connector {
  const { optIn: added = [], ...rest } = options
  const unknown = added.filter(name => !Object.hasOwn(optIn, name))
  if (unknown.length > 0) {
    throw new BiscuitError('CONFIG', `Not an opt-in action of GitHub: ${unknown.join(', ')}`)
  }
  // An opt-in action that the host app did not add has no action, so it gets a skip reason.
  const left = operations.filter(
    operation => !inDefaultSet(operation) && !added.includes(operation.name),
  )
  return githubConnector({
    ...rest,
    actions: actionsFrom(operations.filter(operation => !left.includes(operation))),
    skipped: {
      ...skipped,
      ...Object.fromEntries(left.map(operation => [operation.operation, optIn[operation.name]])),
    },
  })
}

/** The GitHub connector for github.com: each REST action of the schema but the opt-in ones. */
export const github: Connector = createGithub()

export * from './base.js'
export { groups, operations } from './.generated/index.js'
export type * from './.generated/types.js'
export { optIn } from './opt-in.js'
export { skipped } from './skipped.js'
