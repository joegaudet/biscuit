// Hand-written actions for routes that the Benchdog code has and its OpenAPI document does not
// list. Each one was read from the route table of `packages/admin-api/src/index.ts` and its
// validators (Benchdog commit 725d9ea). No schema checks them: a Benchdog release can change them.
import type { JsonSchema, RestOperation, Risk } from '@biscuit-ts/core'

const NOTE = 'This route is not in the OpenAPI document of Benchdog. It was read from the code.'

const environment = {
  type: 'string',
  description: 'The environment name. An unknown name gives 404.',
} as const
const from = {
  type: 'string',
  format: 'date-time',
  description: 'The start of the time range, ISO 8601. Give `from` and `to` together.',
} as const
const to = {
  type: 'string',
  format: 'date-time',
  description: 'The end of the time range, ISO 8601. The range is 400 days or less.',
} as const
const reason = {
  type: 'string',
  minLength: 1,
  maxLength: 1000,
  description: 'Why. Benchdog writes it to the audit log of the Observe config.',
} as const

function operation(
  name: string,
  method: RestOperation['method'],
  path: string,
  risk: Risk,
  title: string,
  description: string,
  params: RestOperation['params'],
  input: JsonSchema,
): RestOperation {
  return {
    kind: 'rest',
    name: `benchdog.observe.${name}`,
    connector: 'benchdog',
    title,
    description: `${description} ${NOTE}`,
    risk,
    operation: `${method} ${path}`,
    generated: false,
    method,
    path,
    params,
    input,
  }
}

export const undocumented: readonly RestOperation[] = [
  operation(
    'listIssues',
    'GET',
    '/observe/issues',
    'read',
    'List the error issues',
    'Lists the error groups (issues) of an environment, each with its count, first and last time, and state. The default range is the last 14 days.',
    { environment: 'query', state: 'query', from: 'query', to: 'query' },
    {
      type: 'object',
      required: ['environment'],
      properties: {
        environment,
        state: { enum: ['open', 'resolved', 'ignored', 'regressed'] },
        from,
        to,
      },
    },
  ),
  operation(
    'getIssue',
    'GET',
    '/observe/issues/{fingerprint}',
    'read',
    'Get an error issue',
    'Reads one issue by its fingerprint, with its newest error records and their stack frames.',
    { fingerprint: 'path', environment: 'query', from: 'query', to: 'query', limit: 'query' },
    {
      type: 'object',
      required: ['fingerprint', 'environment'],
      properties: {
        fingerprint: { type: 'string' },
        environment,
        from,
        to,
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      },
    },
  ),
  operation(
    'setIssueState',
    'PUT',
    '/observe/issues/{fingerprint}',
    'write',
    'Set the state of an error issue',
    'Marks an issue open, resolved or ignored. `release` is the release with the fix, only for `resolved`. Needs the editor role.',
    { fingerprint: 'path' },
    {
      type: 'object',
      required: ['fingerprint', 'environment', 'state', 'reason'],
      properties: {
        fingerprint: { type: 'string' },
        environment,
        state: { enum: ['open', 'resolved', 'ignored'] },
        release: { type: 'string', minLength: 1 },
        reason,
      },
    },
  ),
  operation(
    'listSourceMapReleases',
    'GET',
    '/observe/releases',
    'read',
    'List the releases with source maps',
    'Lists the releases of an environment that have uploaded source maps. A host with no source map store answers 404.',
    { environment: 'query' },
    { type: 'object', required: ['environment'], properties: { environment } },
  ),
  operation(
    'listCodeReleases',
    'GET',
    '/observe/code/releases',
    'read',
    'List the code metadata of the releases',
    'Lists the repository, the commit and the path maps of each release and service, the newest release first.',
    { environment: 'query' },
    { type: 'object', required: ['environment'], properties: { environment } },
  ),
  operation(
    'getRelease',
    'GET',
    '/observe/releases/{release}',
    'read',
    'Get the code metadata of a release',
    'Reads the repository, the commit and the path maps of each service of one release.',
    { release: 'path', environment: 'query' },
    {
      type: 'object',
      required: ['release', 'environment'],
      properties: { release: { type: 'string' }, environment },
    },
  ),
  operation(
    'putRelease',
    'PUT',
    '/observe/releases/{release}',
    'write',
    'Set the code metadata of a release',
    'Sets the repository URL, the commit and the path maps of one service in one release. Needs the editor role.',
    { release: 'path' },
    {
      type: 'object',
      required: ['release', 'environment', 'service', 'reason'],
      properties: {
        release: { type: 'string' },
        environment,
        service: { type: 'string', minLength: 1, maxLength: 200 },
        repositoryUrl: { type: 'string', description: 'An https URL.' },
        commit: { type: 'string', pattern: '^[0-9a-fA-F]{7,40}$' },
        pathMaps: {
          type: 'array',
          maxItems: 20,
          items: {
            type: 'object',
            required: ['from', 'to'],
            properties: {
              from: { type: 'string', minLength: 1, maxLength: 200 },
              to: { type: 'string', maxLength: 200 },
            },
          },
        },
        reason,
      },
    },
  ),
  operation(
    'putAlertRule',
    'PUT',
    '/observe/alerts/rules/{id}',
    'write',
    'Add or change an alert rule',
    'Adds or changes an alert rule of an environment. A rule that fires sends a message to its channels. Needs the editor role.',
    { id: 'path' },
    {
      type: 'object',
      required: ['id', 'environment', 'rule', 'reason'],
      properties: {
        id: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,63}$' },
        environment,
        rule: {
          type: 'object',
          required: ['name', 'conditions', 'windowMinutes', 'channels', 'enabled'],
          properties: {
            name: { type: 'string', minLength: 1 },
            conditions: { type: 'array', minItems: 1, items: { type: 'object' } },
            windowMinutes: { type: 'integer', minimum: 1, maximum: 1440 },
            channels: { type: 'array', minItems: 1, items: { type: 'string' } },
            enabled: { type: 'boolean' },
          },
        },
        reason,
      },
    },
  ),
  operation(
    'listReplays',
    'GET',
    '/observe/replays',
    'read',
    'List the session replays',
    'Lists the session replays of an environment. Give `from` and `to`, or `days` (1, 7 or 30; default 7). Filter with `q`, `signal` and `minDurationMs`.',
    {
      environment: 'query',
      from: 'query',
      to: 'query',
      days: 'query',
      q: 'query',
      signal: 'query',
      minDurationMs: 'query',
    },
    {
      type: 'object',
      required: ['environment'],
      properties: {
        environment,
        from,
        to,
        days: { enum: [1, 7, 30] },
        q: { type: 'string' },
        signal: {
          type: 'array',
          description: 'A replay must have each signal.',
          items: { enum: ['error', 'failed', 'rage', 'dead'] },
        },
        minDurationMs: { type: 'number', minimum: 0 },
      },
    },
  ),
  operation(
    'getReplayTraces',
    'GET',
    '/observe/replays/{replayId}/traces',
    'read',
    'List the traces of a session replay',
    'Lists the traces that belong to one session replay.',
    { replayId: 'path', environment: 'query' },
    {
      type: 'object',
      required: ['replayId', 'environment'],
      properties: { replayId: { type: 'string' }, environment },
    },
  ),
  operation(
    'getReplayErrors',
    'GET',
    '/observe/replays/{replayId}/errors',
    'read',
    'List the errors of a session replay',
    'Lists the error records of one session replay, each with its issue fingerprint, its trace and its stack frames.',
    { replayId: 'path', environment: 'query' },
    {
      type: 'object',
      required: ['replayId', 'environment'],
      properties: { replayId: { type: 'string' }, environment },
    },
  ),
  operation(
    'getAiUsage',
    'GET',
    '/observe/ai',
    'read',
    'Get the AI model usage',
    'Reads the usage of each AI model in a time range of an environment, from the telemetry.',
    { environment: 'query', from: 'query', to: 'query' },
    {
      type: 'object',
      required: ['environment', 'from', 'to'],
      properties: { environment, from, to },
    },
  ),
]
