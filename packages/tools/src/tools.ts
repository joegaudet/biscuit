import {
  BiscuitError,
  validateInput,
  type ActionMeta,
  type Biscuit,
  type Caller,
  type Query,
  type RecordRef,
  type Risk,
  type StoredRecord,
} from '@biscuit-ts/core'
import is from '@sindresorhus/is'
import { createToolNames, type ToolNames } from './names.js'
import {
  contentResult,
  DEFAULT_MAX_RESULT_BYTES,
  errorFields,
  errorResult,
  pendingResult,
  plainResult,
  type ResultOptions,
  type ToolResult,
} from './result.js'
import { clip, compactSchema, objectSchema, type ObjectSchema } from './schema.js'

export interface ToolAnnotations {
  /** The tool changes nothing. */
  readonly readOnly: boolean
  /** The tool can delete data, or its change cannot be undone. */
  readonly destructive: boolean
  /** The tool talks to a service outside Biscuit. */
  readonly openWorld: boolean
}

export interface ToolCallOptions {
  /** Replaces the caller of `createTools` for this call. Host code sets it, never the model. */
  readonly caller?: Caller
  readonly signal?: AbortSignal
  /** The connection to use, for a tool of one action. */
  readonly connectionId?: string
}

export interface BiscuitTool {
  /** Matches `^[a-zA-Z0-9_-]{1,64}$`. */
  readonly name: string
  readonly title: string
  readonly description: string
  readonly inputSchema: ObjectSchema
  readonly risk: Risk
  readonly annotations: ToolAnnotations
  /** The action name, for a tool of one action. */
  readonly action?: string
  /** Never throws. A failure is a result with `isError: true`. */
  execute(input: unknown, callOptions?: ToolCallOptions): Promise<ToolResult>
}

export type CallerSource = Caller | (() => Caller | Promise<Caller>)

export interface CreateToolsOptions {
  /** Who the agent acts for. Required: there is no default caller. */
  readonly caller: CallerSource
  /**
   * The actions that become one tool each: exact names, globs such as `github.issues.*`, or
   * a function. Default: none.
   */
  readonly actions?: readonly string[] | ((meta: ActionMeta) => boolean)
  /** Adds `biscuit_find_actions` and `biscuit_run_action`. Default `true`. */
  readonly discovery?: boolean
  /** Adds the tools that read the mirror and `biscuit_list_connections`. Default `true`. */
  readonly mirror?: boolean
  /** The longest result text, in bytes. Default 100000. `0` turns the limit off. */
  readonly maxResultBytes?: number
  /**
   * Replaces each string under a key that names a credential (`token`, `access_token`,
   * `client_secret`, `password`, …) in the output of a service. Default `true`.
   */
  readonly redactSecrets?: boolean
}

export const META_TOOL_NAMES = [
  'biscuit_find_actions',
  'biscuit_run_action',
  'biscuit_query',
  'biscuit_search',
  'biscuit_get_record',
  'biscuit_links',
  'biscuit_list_connections',
] as const

const MAX_DESCRIPTION = 1024
const RISKS: readonly Risk[] = ['read', 'write', 'destructive', 'public']

/** The annotations of a risk label, for an action of a service. */
export function annotationsOf(risk: Risk): ToolAnnotations {
  return { readOnly: risk === 'read', destructive: risk === 'destructive', openWorld: true }
}

const RISK_NOTE: Record<Exclude<Risk, 'read'>, string> = {
  write: 'Risk: write. It changes data.',
  destructive: 'Risk: destructive. It deletes data, or the change cannot be undone.',
  public: 'Risk: public. Other people see the result.',
}
const WRITE_NOTE = 'The host app can refuse the call or hold it until a person approves it.'

function describe(action: ActionMeta): string {
  const parts = [action.deprecated ? 'Deprecated.' : '', action.description.trim()]
  if (action.risk !== 'read') parts.push(RISK_NOTE[action.risk], WRITE_NOTE)
  return clip(parts.filter(part => part !== '').join(' '), MAX_DESCRIPTION)
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')
  return new RegExp(`^${escaped}$`)
}

function pickDirect(
  all: readonly ActionMeta[],
  filter: CreateToolsOptions['actions'],
): readonly ActionMeta[] {
  if (filter === undefined) return []
  if (is.function(filter)) return all.filter(meta => filter(meta))
  const patterns = filter.map(pattern => ({ pattern, test: globToRegExp(pattern), hits: 0 }))
  const picked = all.filter(meta => {
    let hit = false
    for (const entry of patterns) {
      if (entry.test.test(meta.name)) {
        entry.hits += 1
        hit = true
      }
    }
    return hit
  })
  const unused = patterns.filter(entry => entry.hits === 0).map(entry => entry.pattern)
  if (unused.length > 0) {
    throw new BiscuitError('CONFIG', `No action matches: ${unused.join(', ')}`)
  }
  return picked
}

const REF_PROPERTIES = {
  connector: { type: 'string', description: 'The connector id, for example "github".' },
  type: { type: 'string', description: 'The native type, for example "pull_request".' },
  id: { type: 'string', description: 'The id of the record in the service.' },
} as const

const REF_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['connector', 'type', 'id'],
  properties: REF_PROPERTIES,
} as const

const TYPES_NOTE =
  'Each record has a native type of its service (for example "pull_request" of github, ' +
  '"message" of slack). Some records also map onto a shared type, which is the same for ' +
  'each service: "person", "message", "thread", "work-item", "repo", "event". Set "type" to a ' +
  'native type name. To use a shared type, set "type" to the shared type and "shared" to true.'

const SCHEMAS = {
  biscuit_find_actions: {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: {
        type: 'string',
        description: 'Words to find in the name, the title or the description of an action.',
      },
      connector: { type: 'string', description: 'Limit to one connector, for example "github".' },
      risk: { enum: RISKS, description: 'Limit to one risk label.' },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 10.' },
    },
  },
  biscuit_run_action: {
    type: 'object',
    additionalProperties: false,
    required: ['action'],
    properties: {
      action: {
        type: 'string',
        description:
          'The action name from biscuit_find_actions, for example "github.issues.create".',
      },
      input: { type: 'object', description: 'The input of the action. It must match its schema.' },
      connectionId: {
        type: 'string',
        description: 'The connection to use, from biscuit_list_connections. Optional.',
      },
    },
  },
  biscuit_query: {
    type: 'object',
    additionalProperties: false,
    properties: {
      connectors: {
        type: 'array',
        items: { type: 'string' },
        description: 'Limit to these connector ids.',
      },
      type: {
        type: 'string',
        description: 'A native type name. With "shared": true, a shared type name.',
      },
      shared: {
        type: 'boolean',
        description:
          'true: "type" and "where" use the shared record. With no "type": each record that has a shared type.',
      },
      where: {
        type: 'object',
        description:
          'Equality filters. Each key is a dot path in the native data of the record (with "shared": true, in the shared record). Example: {"state": "open"}.',
      },
      search: { type: 'string', description: 'Words for full-text search.' },
      ids: { type: 'array', items: { type: 'string' }, description: 'Only these record ids.' },
      linkedTo: { ...REF_SCHEMA, description: 'Only records with a link to this record.' },
      updatedSince: { type: 'string', description: 'An ISO time. Only records changed since.' },
      limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 20.' },
      cursor: { type: 'string', description: 'The cursor of the page before, for the next page.' },
      order: { enum: ['updated-desc', 'updated-asc', 'relevance'] },
    },
  },
  biscuit_search: {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: {
      text: { type: 'string', minLength: 1, description: 'The words to search for.' },
      connectors: {
        type: 'array',
        items: { type: 'string' },
        description: 'Limit to these connector ids.',
      },
      type: {
        type: 'string',
        description: 'A native type name. With "shared": true, a shared type name.',
      },
      shared: { type: 'boolean', description: 'true: "type" is a shared type.' },
      limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Default 10.' },
    },
  },
  biscuit_get_record: REF_SCHEMA,
  biscuit_links: REF_SCHEMA,
  biscuit_list_connections: { type: 'object', additionalProperties: false, properties: {} },
} as const satisfies Record<(typeof META_TOOL_NAMES)[number], ObjectSchema>

const READ_LOCAL: ToolAnnotations = { readOnly: true, destructive: false, openWorld: false }

function record(stored: StoredRecord): Record<string, unknown> {
  // The tenant is left out: the caller knows it, and the model does not need it.
  const { tenant: _tenant, syncedAt: _syncedAt, deleted: _deleted, ...rest } = stored
  return rest
}

function hit(stored: StoredRecord): Record<string, unknown> {
  return {
    connector: stored.connector,
    type: stored.type,
    id: stored.id,
    ...(stored.shared ? { sharedType: stored.shared.type } : {}),
    ...(stored.title === undefined ? {} : { title: clip(stored.title, 200) }),
    ...(stored.url === undefined ? {} : { url: stored.url }),
    ...(stored.text === undefined ? {} : { snippet: clip(stored.text, 300) }),
    ...(stored.updatedAt === undefined ? {} : { updatedAt: stored.updatedAt }),
    ...(stored.score === undefined ? {} : { score: stored.score }),
  }
}

function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(word => word !== '')
}

/** Ranks actions for a query. An action must hold one word of the query, at least. */
export function rankActions(actions: readonly ActionMeta[], query: string): ActionMeta[] {
  const terms = [...new Set(words(query))]
  if (terms.length === 0) return [...actions]
  const exact = query.trim().toLowerCase()
  const scored: { meta: ActionMeta; matched: number; score: number }[] = []
  for (const meta of actions) {
    const name = new Set(words(meta.name))
    const lowerName = meta.name.toLowerCase()
    const title = meta.title.toLowerCase()
    const description = meta.description.toLowerCase()
    let matched = 0
    let score = lowerName === exact ? 100 : 0
    for (const term of terms) {
      let points = 0
      if (name.has(term)) points += 4
      else if (lowerName.includes(term)) points += 2
      if (title.includes(term)) points += 2
      if (description.includes(term)) points += 1
      if (points > 0) matched += 1
      score += points
    }
    if (meta.deprecated) score -= 1
    if (matched > 0 || score > 0) scored.push({ meta, matched, score })
  }
  scored.sort(
    (a, b) =>
      b.matched - a.matched || b.score - a.score || a.meta.name.localeCompare(b.meta.name, 'en'),
  )
  return scored.map(entry => entry.meta)
}

function asObject(input: unknown): Record<string, unknown> {
  return is.plainObject(input) ? input : {}
}

/**
 * Turns the actions and the mirror of a `Biscuit` into tools for an agent.
 * Each tool runs through `biscuit.run`, `biscuit.query`, `biscuit.get` or `biscuit.links`,
 * so the policy of the host app decides each call. No tool approves an approval, reads
 * credentials or takes a tenant as input.
 */
export function createTools(biscuit: Biscuit, options: CreateToolsOptions): BiscuitTool[] {
  // A JavaScript caller can leave it out: fail at the start, not at the first call.
  if ((options as Partial<CreateToolsOptions> | undefined)?.caller === undefined) {
    throw new BiscuitError('CONFIG', 'createTools needs a caller. There is no default caller.')
  }
  const results: ResultOptions = {
    maxResultBytes: options.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES,
    redact: options.redactSecrets ?? true,
  }
  const all = biscuit.actions()
  const names = createToolNames(
    all.map(meta => meta.name),
    { reserved: META_TOOL_NAMES },
  )
  const direct = pickDirect(all, options.actions)

  async function callerOf(callOptions?: ToolCallOptions): Promise<Caller> {
    const source = callOptions?.caller ?? options.caller
    const caller = is.function(source) ? await source() : source
    if (!is.plainObject(caller) || !is.nonEmptyString(caller.tenant)) {
      throw new BiscuitError('REFUSED', 'The call has no caller with a tenant.')
    }
    return caller
  }

  async function guard(run: () => Promise<ToolResult>): Promise<ToolResult> {
    try {
      return await run()
    } catch (error) {
      return errorResult(error)
    }
  }

  async function runAction(
    action: string,
    input: unknown,
    callOptions: ToolCallOptions | undefined,
    connectionId: string | undefined,
  ): Promise<ToolResult> {
    const caller = await callerOf(callOptions)
    const result = await biscuit.run(action, input ?? {}, caller, {
      ...(connectionId === undefined ? {} : { connectionId }),
      ...(callOptions?.signal === undefined ? {} : { signal: callOptions.signal }),
    })
    if (result.status === 'pending') return pendingResult(result.approval)
    return contentResult(result.output, results, {
      fields: { action, ...(result.rateLimit ? { rateLimit: result.rateLimit } : {}) },
      ...(is.array(result.output) ? { list: '' } : {}),
    })
  }

  const tools: BiscuitTool[] = direct.map(meta => ({
    name: names.toolName(meta.name),
    title: meta.title,
    description: describe(meta),
    inputSchema: objectSchema(meta.input),
    risk: meta.risk,
    annotations: annotationsOf(meta.risk),
    action: meta.name,
    execute: (input, callOptions) =>
      guard(() => runAction(meta.name, input, callOptions, callOptions?.connectionId)),
  }))

  function meta(
    name: (typeof META_TOOL_NAMES)[number],
    title: string,
    description: string,
    risk: Risk,
    annotations: ToolAnnotations,
    run: (input: Record<string, unknown>, callOptions?: ToolCallOptions) => Promise<ToolResult>,
  ): BiscuitTool {
    const inputSchema: ObjectSchema = SCHEMAS[name]
    const shape = { name, connector: 'biscuit', title, description, risk, input: inputSchema }
    return {
      name,
      title,
      description,
      inputSchema,
      risk,
      annotations,
      execute: (input, callOptions) =>
        guard(() => {
          validateInput(shape, input ?? {})
          return run(asObject(input), callOptions)
        }),
    }
  }

  if (options.discovery ?? true) {
    const directNames = new Map(direct.map(action => [action.name, names.toolName(action.name)]))
    tools.push(
      meta(
        'biscuit_find_actions',
        'Find actions',
        'Finds actions of the connected services (GitHub, Slack and others) by words. ' +
          'Returns the name, the description, the risk label and a short input schema of each. ' +
          'Run a result with biscuit_run_action.',
        'read',
        READ_LOCAL,
        async input => {
          const connector = input['connector'] as string | undefined
          const risk = input['risk'] as Risk | undefined
          const limit = (input['limit'] as number | undefined) ?? 10
          const pool = biscuit.actions({
            ...(connector === undefined ? {} : { connector }),
            ...(risk === undefined ? {} : { risk }),
          })
          const ranked = rankActions(pool, String(input['query']))
          return plainResult(
            {
              total: ranked.length,
              actions: ranked.slice(0, limit).map(action => ({
                action: action.name,
                title: action.title,
                description: clip(action.description.trim(), 300),
                risk: action.risk,
                ...(action.deprecated ? { deprecated: true } : {}),
                ...(directNames.has(action.name) ? { tool: directNames.get(action.name) } : {}),
                input: compactSchema(action.input),
              })),
            },
            { ...results, hint: 'Use a smaller limit or more exact words.' },
          )
        },
      ),
      meta(
        'biscuit_run_action',
        'Run an action',
        'Runs one action by its name, with an input that matches its schema. Find the name and ' +
          'the schema with biscuit_find_actions. ' +
          WRITE_NOTE +
          ' A result with the status "pending_approval" means that nothing ran: do not try again.',
        'destructive',
        { readOnly: false, destructive: true, openWorld: true },
        async (input, callOptions) => {
          const given = String(input['action'])
          const action = names.actionName(given) ?? given
          const connectionId =
            (input['connectionId'] as string | undefined) ?? callOptions?.connectionId
          return runAction(action, input['input'], callOptions, connectionId)
        },
      ),
    )
  }

  if (options.mirror ?? true) {
    const queryHint = 'Use a smaller limit or a narrower query.'
    tools.push(
      meta(
        'biscuit_query',
        'Query the mirror',
        'Lists and filters the records that Biscuit mirrors from the connected services. ' +
          TYPES_NOTE +
          ' The result holds the full records and a cursor when there is a next page.',
        'read',
        READ_LOCAL,
        async (input, callOptions) => {
          const caller = await callerOf(callOptions)
          const query = { limit: 20, ...input } as Query
          const page = await biscuit.query(query, caller)
          return contentResult(
            {
              records: page.records.map(record),
              ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
            },
            { ...results, hint: queryHint },
            { list: 'records' },
          )
        },
      ),
      meta(
        'biscuit_search',
        'Search the mirror',
        'Searches the mirrored records of each connected service by text, ranked. ' +
          'Returns the reference, the title, the URL and a short part of the text of each hit. ' +
          'Read a full record with biscuit_get_record. ' +
          TYPES_NOTE,
        'read',
        READ_LOCAL,
        async (input, callOptions) => {
          const caller = await callerOf(callOptions)
          const query: Query = {
            search: String(input['text']),
            order: 'relevance',
            limit: (input['limit'] as number | undefined) ?? 10,
            ...(input['connectors'] === undefined
              ? {}
              : { connectors: input['connectors'] as string[] }),
            ...(input['type'] === undefined ? {} : { type: String(input['type']) }),
            ...(input['shared'] === true ? { shared: true } : {}),
          }
          const page = await biscuit.query(query, caller)
          return contentResult(
            { hits: page.records.map(hit) },
            { ...results, hint: queryHint },
            { list: 'hits' },
          )
        },
      ),
      meta(
        'biscuit_get_record',
        'Get a record',
        'Reads one mirrored record by its connector, native type and id.',
        'read',
        READ_LOCAL,
        async (input, callOptions) => {
          const caller = await callerOf(callOptions)
          const stored = await biscuit.get(input as unknown as RecordRef, caller)
          if (stored === undefined) {
            return errorFields('NOT_FOUND', 'No such record, or the caller cannot see it.')
          }
          return contentResult(record(stored), {
            ...results,
            hint: 'The record is too long to show in full.',
          })
        },
      ),
      meta(
        'biscuit_links',
        'Get the links of a record',
        'Lists the links between one mirrored record and other records, in each service. ' +
          'A link has a relation such as "mentions" or "same-person".',
        'read',
        READ_LOCAL,
        async (input, callOptions) => {
          const caller = await callerOf(callOptions)
          const links = await biscuit.links(input as unknown as RecordRef, caller)
          return contentResult({ links }, results, { list: 'links' })
        },
      ),
      meta(
        'biscuit_list_connections',
        'List connections',
        'Lists the connections that the caller can use: the id, the connector, the kind ' +
          '("user": the grant of the caller; "install": a bot or an app install), the account ' +
          'label and the status.',
        'read',
        READ_LOCAL,
        async (_input, callOptions) => {
          const caller = await callerOf(callOptions)
          const connections = await biscuit.connections.list(caller)
          return contentResult(
            {
              // Only these fields. The scopes, the meta and each credential stay in the server.
              connections: connections
                .filter(
                  connection =>
                    connection.status !== 'removed' &&
                    (connection.kind === 'install' ||
                      (caller.userId !== undefined && connection.userId === caller.userId)),
                )
                .map(connection => ({
                  id: connection.id,
                  connector: connection.connector,
                  kind: connection.kind,
                  accountLabel: connection.accountLabel ?? connection.account,
                  status: connection.status,
                })),
            },
            results,
            { list: 'connections' },
          )
        },
      ),
    )
  }
  return tools
}

/** The names of the tools, with the way back to the action names. */
export function toolNamesOf(biscuit: Biscuit): ToolNames {
  return createToolNames(
    biscuit.actions().map(action => action.name),
    { reserved: META_TOOL_NAMES },
  )
}
