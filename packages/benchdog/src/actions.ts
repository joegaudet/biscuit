// The actions of the connector: the generated base, the reviewed overrides, the wrappers
// that show the ETag and the approval of Benchdog, and the hand-written undocumented routes.
import { isArray, isPlainObject, isString } from '@sindresorhus/is'
import {
  defineAction,
  restAction,
  restRequest,
  type Action,
  type ActionContext,
  type JsonSchema,
  type RestOperation,
} from '@biscuit-ts/core'
import { operations } from './.generated/index.js'
import { review } from './overrides.js'
import { undocumented } from './undocumented.js'

type Input = Readonly<Record<string, unknown>>

/** The output of a change that a protected environment can hold for an approval. */
export interface BenchdogChangeResult {
  /** `true`: Benchdog applied the change. `false`: it waits for a Benchdog approval. */
  readonly applied: boolean
  /** The answer of Benchdog for an applied change: the flag or the segment. A delete gives none. */
  readonly result?: unknown
  /** The ETag of the flag set after the change, when Benchdog sends one. */
  readonly etag?: string
  /**
   * The approval request of Benchdog (status 202). It is not an approval of Biscuit: a second
   * person decides it in Benchdog, or with `benchdog.approvals.decide`.
   */
  readonly benchdogApproval?: unknown
  readonly note?: string
}

const IF_MATCH: JsonSchema = {
  type: 'string',
  description:
    'The `etag` of `benchdog.flags.get` or `benchdog.flags.list`. Benchdog answers 412 when the flag set changed after that read.',
}

const CHANGE_OUTPUT: JsonSchema = {
  type: 'object',
  required: ['applied'],
  properties: {
    applied: {
      type: 'boolean',
      description: 'false: the environment is protected and the change waits in Benchdog.',
    },
    result: { description: 'The saved flag or segment.' },
    etag: { type: 'string' },
    benchdogApproval: {
      type: 'object',
      description: 'The approval request of Benchdog. A second person must decide it.',
    },
    note: { type: 'string' },
  },
}

/** Renames `If-Match` to `ifMatch` in an input schema. */
function withIfMatch(input: JsonSchema): JsonSchema {
  const properties = isPlainObject(input.properties) ? { ...input.properties } : {}
  if (!('If-Match' in properties)) return input
  delete properties['If-Match']
  return { ...input, properties: { ...properties, ifMatch: IF_MATCH } }
}

function request(operation: RestOperation, input: Input): ReturnType<typeof restRequest> {
  const { ifMatch, ...rest } = input
  return restRequest(operation, isString(ifMatch) ? { ...rest, 'If-Match': ifMatch } : rest)
}

/** A write that answers 202 with an approval of Benchdog in a protected environment. */
function changeAction(operation: RestOperation): Action {
  return defineAction<Input, BenchdogChangeResult>({
    ...operation,
    input: withIfMatch(operation.input),
    output: CHANGE_OUTPUT,
    async run(context: ActionContext, input: Input) {
      const response = await context.http.request({
        ...request(operation, input),
        ...(context.signal ? { signal: context.signal } : {}),
      })
      if (response.status === 202) {
        return {
          applied: false,
          benchdogApproval: response.data,
          note:
            'Benchdog did not apply the change. The environment is protected. ' +
            'The change waits for an approval in Benchdog, by a person who did not ask for it.',
        }
      }
      const etag = response.headers.get('etag')
      return {
        applied: true,
        ...(response.data === undefined ? {} : { result: response.data }),
        ...(etag ? { etag } : {}),
      }
    },
  })
}

/** A read of the flag set that also returns the ETag. */
function etagAction(operation: RestOperation, key: 'flag' | 'flagSet'): Action {
  return defineAction<Input, Record<string, unknown>>({
    ...operation,
    output: {
      type: 'object',
      required: [key],
      properties: {
        etag: { type: 'string', description: 'The version of the flag set of the environment.' },
        [key]: operation.output ?? {},
      },
    },
    async run(context: ActionContext, input: Input) {
      const response = await context.http.request({
        ...restRequest(operation, input),
        ...(context.signal ? { signal: context.signal } : {}),
      })
      const etag = response.headers.get('etag')
      return { ...(etag ? { etag } : {}), [key]: response.data }
    },
  })
}

/** Removes the signing secret of each webhook channel. Only an admin token gets them at all. */
export function withoutChannelSecrets(alerts: unknown): unknown {
  if (!isPlainObject(alerts) || !isArray(alerts.channels)) return alerts
  return {
    ...alerts,
    channels: alerts.channels.map(channel => {
      if (!isPlainObject(channel) || !('secret' in channel)) return channel
      const { secret: _secret, ...rest } = channel
      return { ...rest, hasSecret: true }
    }),
  }
}

const getAlerts = defineAction<Input, unknown>({
  name: 'benchdog.observe.getAlerts',
  connector: 'benchdog',
  title: 'Get the alert rules and channels',
  description:
    'Reads the alert rules, the channels and the alerts that fire now, for one environment. ' +
    'The signing secret of a webhook channel is removed from the output. ' +
    'This route is not in the OpenAPI document of Benchdog. It was read from the code.',
  risk: 'read',
  operation: 'GET /observe/alerts',
  generated: false,
  input: {
    type: 'object',
    required: ['environment'],
    properties: { environment: { type: 'string', description: 'The environment name.' } },
  },
  async run(context, input) {
    const response = await context.http.request({
      url: '/observe/alerts',
      query: { environment: input.environment },
      ...(context.signal ? { signal: context.signal } : {}),
    })
    return withoutChannelSecrets(response.data)
  },
})

const CHANGES = new Set([
  'benchdog.flags.put',
  'benchdog.flags.delete',
  'benchdog.flags.promote',
  'benchdog.segments.put',
  'benchdog.segments.delete',
])
const ETAG_READS: Readonly<Record<string, 'flag' | 'flagSet'>> = {
  'benchdog.flags.get': 'flag',
  'benchdog.flags.list': 'flagSet',
}

/** The reviewed operations of the OpenAPI document, as data. */
export const reviewed: readonly RestOperation[] = review(operations)

export const actions: readonly Action[] = [
  ...reviewed.map(operation => {
    if (CHANGES.has(operation.name)) return changeAction(operation)
    const key = ETAG_READS[operation.name]
    return key ? etagAction(operation, key) : restAction(operation)
  }),
  ...undocumented.map(operation => restAction(operation)),
  getAlerts,
]
