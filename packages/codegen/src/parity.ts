import is from '@sindresorhus/is'

export interface ParityResult {
  /** Schema operations with no action and no `skipped` entry. */
  readonly missing: string[]
  /** Operations that an action or a `skipped` entry names, but the schema does not have. */
  readonly extra: string[]
  readonly ok: boolean
}

type HasOperation = string | { readonly operation?: string }

function ids(list: readonly HasOperation[]): string[] {
  const out: string[] = []
  for (const item of list) {
    const id = is.string(item) ? item : item.operation
    if (is.string(id)) out.push(id)
  }
  return out
}

/**
 * Compares the operations of a schema with the actions of a connector, by `operation`.
 * `skipped` is `Connector.skipped`: the operations that have no action on purpose.
 * An action with no `operation` (written by hand, outside the schema) does not count.
 */
export function parity(
  schemaOperations: readonly HasOperation[],
  connectorActions: readonly HasOperation[],
  skipped: Readonly<Record<string, string>> | readonly string[] = {},
): ParityResult {
  const schema = new Set(ids(schemaOperations))
  const actions = new Set(ids(connectorActions))
  const skips = new Set<string>(is.array<string>(skipped) ? skipped : Object.keys(skipped))
  const missing = [...schema].filter(id => !actions.has(id) && !skips.has(id)).sort()
  const extra = [...new Set([...actions, ...skips])].filter(id => !schema.has(id)).sort()
  return { missing, extra, ok: missing.length === 0 && extra.length === 0 }
}
