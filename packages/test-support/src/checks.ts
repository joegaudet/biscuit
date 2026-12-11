// The checks of the connector conformance suite. Each check returns a list of problems, and
// each problem names the action, the resource or the fixture at fault. `connectorConformance`
// (in `conformance.ts`) turns each check into a vitest test.
import { Worker } from 'node:worker_threads'
import { isArray, isBoolean, isFunction, isPlainObject, isString } from '@sindresorhus/is'
import {
  defineConnector,
  findMentions,
  inputIssues,
  isBiscuitError,
  type Action,
  type AuthContext,
  type Connection,
  type Connector,
  type Credentials,
  type Json,
  type OAuth2Spec,
  type RecordRef,
  type WebhookRequest,
} from '@biscuit-ts/core'
import type { FakeService, FakeServiceOptions } from './fake-service.js'
import {
  DEFAULT_SECRETS,
  FAKE_ACCESS_TOKEN,
  FAKE_REFRESHED_TOKEN,
  FAKE_REFRESH_TOKEN,
  harness,
  type Harness,
} from './harness.js'
import {
  changeProblems,
  describeChange,
  holdsSecret,
  recordProblems,
  type RecordCheckOptions,
} from './validate.js'
import {
  WEBHOOK_SCHEMES,
  webhookRequest,
  type WebhookScheme,
  type WebhookSigner,
} from './webhooks.js'

export type CheckId =
  | 'define'
  | 'actions.names'
  | 'actions.meta'
  | 'actions.input'
  | 'actions.risk'
  | 'parity'
  | 'auth.specs'
  | 'auth.oauth'
  | 'auth.token'
  | 'http.origin'
  | 'http.refresh'
  | 'http.leak'
  | 'webhooks.signature'
  | 'webhooks.delivery'
  | 'webhooks.changes'
  | 'sync.pull'
  | 'sync.resume'
  | 'sync.fetch'
  | 'references.pattern'
  | 'references.samples'

export interface Problem {
  readonly check: CheckId
  /** The action, the resource, the auth spec or the fixture at fault. */
  readonly subject: string
  readonly message: string
}

/** One webhook event of the service. A `Fixture` fits. */
export interface WebhookFixture {
  readonly name: string
  /** The event body. A value that is not a string is sent as JSON. */
  readonly body: unknown
  /** The other headers of the event, for example `x-github-event`. */
  readonly headers?: Readonly<Record<string, string>>
  readonly query?: Readonly<Record<string, string>>
}

export interface WebhookCheckOptions {
  /** A built-in scheme, or a function that returns the signature headers. */
  readonly scheme: WebhookScheme | WebhookSigner
  /** The value of the signing secret. Also put it in `secrets`, under the name the connector reads. */
  readonly secret: string
  /** The signature header, for the "missing header" check. Needed with a custom scheme. */
  readonly signatureHeader?: string
  /** `true` when a custom scheme signs a timestamp. Built-in schemes know it. */
  readonly timestamped?: boolean
  /** How old the stale request is, in seconds. Default 3600. */
  readonly staleSeconds?: number
  /** Changes the body before it is signed, for a timestamp in the body. */
  readonly prepareBody?: (body: unknown, timestamp: Date) => unknown
  /** The least number of changes that each fixture must give. Default 0. */
  readonly minChanges?: number
}

export interface SyncCheckOptions {
  /** The record to read again with `fetch`. Default: the first record of the pull. `false`: skip. */
  readonly refetch?: RecordRef | false
  /** `true` when the service has one page only, so no middle cursor exists. */
  readonly singlePage?: boolean
  readonly maxPages?: number
}

export interface ConformanceOptions {
  /** Adds the routes and the fixtures to the fake service. Runs for each check. */
  readonly routes?: (service: FakeService) => void
  /** Options of the fake service: `openapi`, `graphqlSchema`, `graphqlPath`, `baseUrl`. */
  readonly service?: Partial<FakeServiceOptions>
  /** The secrets of the connector, by name. `clientId` and `clientSecret` have fake defaults. */
  readonly secrets?: Readonly<Record<string, string>>
  readonly settings?: Readonly<Record<string, Json>>
  /** Fields of the test connection, for example `account` or `meta`. */
  readonly connection?: Partial<Omit<Connection, 'createdAt' | 'updatedAt' | 'connector'>>
  /** The credentials of the test connection. Default: the fake access token. */
  readonly credentials?: Credentials
  /** Other origins that can get credentials, for example an upload host. */
  readonly authOrigins?: readonly string[]

  /** The least length of a description. Default 12. */
  readonly minDescriptionLength?: number
  /** Names of `read` actions that use a mutating method on purpose (a POST `/query`). */
  readonly readExceptions?: readonly string[]
  /** The operation ids of the service schema, from codegen (FR-3). */
  readonly schemaOperations?: readonly string[]

  readonly oauth?: {
    /** More fields of the fake token response, for example `team` for Slack. */
    readonly token?: Readonly<Record<string, unknown>>
  }
  /** The callback parameters of a `custom` auth spec, by its index in `connector.auth`. */
  readonly customAuth?: Readonly<Record<number, Readonly<Record<string, string>>>>
  /** Inputs to run, by action name. The outputs and the errors are scanned for the fake token. */
  readonly actionSamples?: Readonly<Record<string, unknown>>

  readonly webhook?: WebhookCheckOptions
  readonly webhookFixtures?: readonly WebhookFixture[]

  /** Options for each sync resource, by its name. */
  readonly sync?: Readonly<Record<string, SyncCheckOptions>>
  /** The native types whose records need `text`. Default: message and work-item types. */
  readonly searchableTypes?: readonly string[]

  /** A text with a URL or a key, and the ref that it must give. `null`: no ref. */
  readonly referenceSamples?: readonly { text: string; ref: RecordRef | null }[]
  /** The time box of each pattern, in ms. Default 2000. */
  readonly referenceTimeoutMs?: number

  /** Checks to leave out. Say why in a comment. */
  readonly skip?: readonly CheckId[]
}

export interface Check {
  readonly id: CheckId
  readonly title: string
  /** Why the check does not apply to this connector, when it does not. */
  readonly skipped?: string
  run(): Promise<Problem[]>
}

export interface CheckResult {
  readonly id: CheckId
  readonly title: string
  readonly skipped?: string
  readonly problems: readonly Problem[]
}

const CONNECTOR_ID = /^[a-z][a-z0-9_-]*$/
const ACTION_NAME = /^[a-z][a-z0-9_-]*(\.[A-Za-z0-9_-]+)+$/
const RISKS = new Set(['read', 'write', 'destructive', 'public'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const DESTRUCTIVE_WORDS = new Set(['delete', 'remove', 'destroy', 'archive', 'purge'])
const JSON_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const PROBE = '/__biscuit_probe__'
const ELSEWHERE = 'https://elsewhere.biscuit-test.invalid/probe'

type AnyAction = Action & {
  kind?: string
  method?: string
  path?: string
  operationType?: string
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

/** Splits `deleteFile`, `remove_label` or `issue-archive` into lower case words. */
function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word.toLowerCase())
}

// ───────────────────────────── static checks ─────────────────────────────

function checkNames(connector: Connector, add: Add): void {
  if (!isString(connector.id) || !CONNECTOR_ID.test(connector.id)) {
    add(String(connector.id), 'the connector id must be lower case letters, digits, "-" or "_"')
  }
  const seen = new Set<string>()
  for (const action of connector.actions ?? []) {
    const name = String(action?.name)
    if (!isString(action?.name) || !ACTION_NAME.test(action.name)) {
      add(name, 'the name is not well-formed: use <connector>.<group>.<verb>')
      continue
    }
    if (action.connector !== connector.id) {
      add(name, `\`connector\` is "${action.connector}", not "${connector.id}"`)
    }
    if (!name.startsWith(`${connector.id}.`))
      add(name, `the name must start with "${connector.id}."`)
    if (seen.has(name)) add(name, 'the name is used two times')
    seen.add(name)
  }
  const types = new Set<string>()
  for (const type of connector.types ?? []) {
    if (types.has(type.name)) add(`type ${type.name}`, 'the type name is used two times')
    types.add(type.name)
  }
}

function checkMeta(connector: Connector, options: ConformanceOptions, add: Add): void {
  const min = options.minDescriptionLength ?? 12
  for (const action of connector.actions ?? []) {
    const name = String(action?.name)
    if (!isString(action.title) || action.title.trim() === '') add(name, 'the title is missing')
    if (!isString(action.description) || action.description.trim().length < min) {
      add(name, `the description must have ${min} characters or more: an agent picks a tool by it`)
    } else if (isString(action.title) && action.description.trim() === action.title.trim()) {
      add(name, 'the description only repeats the title')
    }
    if (!RISKS.has(action.risk)) {
      add(name, `the risk ${JSON.stringify(action.risk)} is not read, write, destructive or public`)
    }
  }
}

function schemaProblems(schema: unknown, root: unknown, path: string, out: string[]): void {
  if (out.length >= 5 || isBoolean(schema)) return
  if (!isPlainObject(schema)) {
    out.push(`${path || '(input)'} is not a schema object`)
    return
  }
  if (schema.type !== undefined) {
    const types = isArray(schema.type) ? schema.type : [schema.type]
    for (const type of types) {
      if (!isString(type) || !JSON_TYPES.has(type)) {
        out.push(`${path}/type ${JSON.stringify(type)} is not a JSON Schema type`)
      }
    }
  }
  if (schema.required !== undefined) {
    if (!isArray(schema.required) || !schema.required.every(isString)) {
      out.push(`${path}/required must be a list of strings`)
    }
  }
  if (schema.enum !== undefined && (!isArray(schema.enum) || schema.enum.length === 0)) {
    out.push(`${path}/enum must be a list that is not empty`)
  }
  if (isString(schema.$ref)) {
    if (!schema.$ref.startsWith('#')) {
      out.push(`${path}/$ref "${schema.$ref}" points outside the input schema`)
    } else if (schema.$ref !== '#' && pointer(root, schema.$ref) === undefined) {
      out.push(`${path}/$ref "${schema.$ref}" does not resolve`)
    }
  }
  for (const key of ['properties', 'patternProperties', '$defs', 'definitions']) {
    const map = schema[key]
    if (map === undefined) continue
    if (!isPlainObject(map)) {
      out.push(`${path}/${key} must be an object`)
      continue
    }
    for (const [name, child] of Object.entries(map)) {
      schemaProblems(child, root, `${path}/${key}/${name}`, out)
    }
  }
  for (const key of ['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains']) {
    if (schema[key] !== undefined) schemaProblems(schema[key], root, `${path}/${key}`, out)
  }
  for (const key of ['allOf', 'anyOf', 'oneOf', 'prefixItems']) {
    const list = schema[key]
    if (list === undefined) continue
    if (!isArray(list)) out.push(`${path}/${key} must be a list`)
    else list.forEach((child, index) => schemaProblems(child, root, `${path}/${key}/${index}`, out))
  }
}

function pointer(root: unknown, ref: string): unknown {
  let current: unknown = root
  for (const raw of ref.replace(/^#\/?/, '').split('/')) {
    if (raw === '') continue
    const key = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~')
    if (isArray(current)) current = current[Number(key)]
    else if (isPlainObject(current)) current = current[key]
    else return undefined
  }
  return current
}

function checkInputs(connector: Connector, add: Add): void {
  for (const action of connector.actions ?? []) {
    const name = String(action?.name)
    if (!isPlainObject(action.input)) {
      add(name, '`input` must be a JSON Schema object')
      continue
    }
    if (action.input.type !== 'object') {
      add(name, "`input` must have `type: 'object'`: the input of an action is an object")
      continue
    }
    const found: string[] = []
    schemaProblems(action.input, action.input, '', found)
    if (found.length === 0) {
      try {
        inputIssues(action, {})
      } catch (error) {
        found.push(`the schema does not compile (${errorText(error)})`)
      }
    }
    for (const message of found) add(name, `input schema: ${message}`)
  }
}

function checkRisks(connector: Connector, options: ConformanceOptions, add: Add): void {
  const exceptions = new Set(options.readExceptions ?? [])
  for (const action of (connector.actions ?? []) as AnyAction[]) {
    if (action.risk !== 'read' || exceptions.has(action.name)) continue
    const method = isString(action.method) ? action.method.toUpperCase() : undefined
    if (action.kind === 'rest' && method !== undefined && !SAFE_METHODS.has(method)) {
      add(
        action.name,
        `the risk is \`read\` but the method is ${method} ${action.path ?? ''}. ` +
          'Label it write, destructive or public, or list it in `readExceptions`',
      )
      continue
    }
    if (action.kind === 'graphql' && action.operationType === 'mutation') {
      add(action.name, 'the risk is `read` but the operation is a GraphQL mutation')
      continue
    }
    // A schema says that these change nothing. For the rest, the name is the only sign.
    const provenRead =
      (action.kind === 'rest' && method !== undefined) ||
      (action.kind === 'graphql' && action.operationType === 'query')
    if (provenRead) continue
    const last = words(String(action.name).split('.').at(-1) ?? '')
    const verb = [last[0], last.at(-1)].find(
      word => word !== undefined && DESTRUCTIVE_WORDS.has(word),
    )
    if (verb) {
      add(
        action.name,
        `the name says "${verb}" but the risk is \`read\`. Label it destructive, or list it in \`readExceptions\``,
      )
    }
  }
}

function checkParity(connector: Connector, options: ConformanceOptions, add: Add): void {
  const covered = new Set<string>()
  for (const action of connector.actions ?? []) {
    if (isString(action.operation)) covered.add(action.operation)
  }
  const skipped = connector.skipped ?? {}
  for (const [operation, reason] of Object.entries(skipped)) {
    if (!isString(reason) || reason.trim() === '') {
      add(operation, 'the entry in `connector.skipped` has no reason')
    }
  }
  for (const operation of options.schemaOperations ?? []) {
    if (covered.has(operation) || Object.hasOwn(skipped, operation)) continue
    add(operation, 'the schema operation has no action and no entry in `connector.skipped`')
  }
}

function checkAuthSpecs(connector: Connector, add: Add): void {
  if (!isArray(connector.auth) || connector.auth.length === 0) {
    add(connector.id, 'the connector has no auth spec')
    return
  }
  connector.auth.forEach((spec, index) => {
    const subject = `auth[${index}] (${spec.type})`
    if (!isArray(spec.secrets) || !spec.secrets.every(name => isString(name) && name !== '')) {
      add(subject, '`secrets` must list the secret names that the spec reads')
      return
    }
    if (spec.type === 'oauth2') {
      if (!spec.secrets.includes('clientId')) {
        add(subject, '`secrets` must list "clientId": the OAuth flow reads it')
      }
      for (const key of ['authorizeUrl', 'tokenUrl'] as const) {
        if (!isString(spec[key]) || !/^https:\/\//.test(spec[key])) {
          add(subject, `\`${key}\` must be an https URL`)
        }
      }
      if (!isFunction(spec.identify)) add(subject, '`identify` is missing')
    }
    if (spec.type === 'token' && !isFunction(spec.identify)) add(subject, '`identify` is missing')
    if (spec.type === 'custom' && !isFunction(spec.complete)) add(subject, '`complete` is missing')
  })
}

// ───────────────────────────── the test runtime ─────────────────────────────

type Add = (subject: string, message: string) => void

interface Env {
  readonly connector: Connector
  readonly options: ConformanceOptions
  /** Each secret value that must not leave the server. */
  readonly secretValues: readonly string[]
}

function secretValuesOf(options: ConformanceOptions): string[] {
  const values = [FAKE_ACCESS_TOKEN, FAKE_REFRESH_TOKEN, FAKE_REFRESHED_TOKEN]
  const credentials = options.credentials
  if (credentials) {
    values.push(credentials.accessToken ?? '', credentials.refreshToken ?? '')
    values.push(...Object.values(credentials.extra ?? {}))
  }
  for (const [name, value] of Object.entries({ ...DEFAULT_SECRETS, ...options.secrets })) {
    if (name !== 'clientId') values.push(value)
  }
  if (options.webhook) values.push(options.webhook.secret)
  return [...new Set(values.filter(value => value.length >= 6))]
}

function tokenResponse(spec: OAuth2Spec, options: ConformanceOptions, accessToken: string): object {
  return {
    access_token: accessToken,
    refresh_token: FAKE_REFRESH_TOKEN,
    token_type: 'bearer',
    expires_in: 3600,
    scope: spec.scopes.join(' '),
    ...options.oauth?.token,
  }
}

async function makeHarness(
  env: Env,
  over: {
    connection?: ConformanceOptions['connection'] | false
    credentials?: Credentials
    routes?: (service: FakeService) => void
  } = {},
): Promise<Harness> {
  const { connector, options } = env
  return harness(connector, {
    ...(options.service ? { serviceOptions: options.service } : {}),
    routes(service) {
      // The defaults first: a route of the connector author wins.
      for (const spec of connector.auth) {
        if (spec.type !== 'oauth2') continue
        service.on('POST', spec.tokenUrl, request => {
          const form = isPlainObject(request.body) ? request.body : {}
          const refresh = form.grant_type === 'refresh_token'
          return tokenResponse(spec, options, refresh ? FAKE_REFRESHED_TOKEN : FAKE_ACCESS_TOKEN)
        })
      }
      service.on('GET', PROBE, { ok: true })
      service.on('GET', ELSEWHERE, { ok: true })
      over.routes?.(service)
      options.routes?.(service)
    },
    ...(options.secrets ? { secrets: options.secrets } : {}),
    ...(options.settings ? { settings: options.settings } : {}),
    connection:
      over.connection === false ? false : { ...options.connection, ...(over.connection ?? {}) },
    ...((over.credentials ?? options.credentials)
      ? { credentials: over.credentials ?? options.credentials }
      : {}),
  })
}

/** What the fake service saw that must fail a check. */
function finish(env: Env, h: Harness, subject: string, add: Add): void {
  const { service } = h
  for (const request of service.unmatched) {
    const what =
      request.graphql && request.route === undefined && request.method === 'POST'
        ? `GraphQL ${request.graphql.operationName ?? request.graphql.field} (${request.path})`
        : `${request.method} ${request.url.origin}${request.url.pathname}`
    add(subject, `the fake service has no route for ${what}. Add it in \`options.routes\``)
  }
  for (const violation of service.violations) add(subject, `schema: ${violation}`)
  // The token URL gets the client secret and the refresh token. That is the OAuth flow.
  const allowed = [...(env.options.authOrigins ?? [])]
  for (const spec of env.connector.auth) {
    if (spec.type === 'oauth2') allowed.push(new URL(spec.tokenUrl).origin)
  }
  for (const leak of service.authLeaks(env.secretValues, allowed)) {
    add(subject, `credentials went to another origin: ${leak.method} ${leak.url.origin}`)
  }
}

function authContext(env: Env, h: Harness): AuthContext {
  return {
    async secret(name) {
      const value = h.secrets[name]
      if (!isString(value) || value === '') {
        throw new Error(`The secret "${name}" is missing. Add it to \`options.secrets\`.`)
      }
      return value
    },
    fetch: h.service.fetch,
    redirectUri: 'https://app.biscuit-test.invalid/callback',
    settings: env.options.settings ?? {},
  }
}

// ───────────────────────────── auth ─────────────────────────────

const REDIRECT = 'https://app.biscuit-test.invalid/callback'

async function checkOAuth(env: Env, add: Add): Promise<void> {
  const { connector } = env
  for (const [index, spec] of connector.auth.entries()) {
    if (spec.type !== 'oauth2' && spec.type !== 'custom') continue
    const subject = `auth[${index}] (${spec.type})`
    const params = env.options.customAuth?.[index]
    if (spec.type === 'custom' && !params) continue
    const h = await makeHarness(env, { connection: false })
    try {
      let state = ''
      if (spec.type === 'oauth2' || isFunction(spec.startUrl)) {
        const started = await h.biscuit.connections.start(connector.id, {
          caller: h.caller,
          redirectUri: REDIRECT,
          authIndex: index,
        })
        state = started.state
        if (spec.type === 'oauth2') {
          const url = new URL(started.url)
          const authorize = new URL(spec.authorizeUrl)
          if (url.origin !== authorize.origin || url.pathname !== authorize.pathname) {
            add(subject, 'the start URL is not the `authorizeUrl`')
          }
          if (url.searchParams.get('client_id') !== h.secrets.clientId) {
            add(subject, 'the start URL has no `client_id`')
          }
          if (holdsSecret(started.url, env.secretValues)) {
            add(subject, 'the start URL holds a secret')
          }
        }
      }
      const connection = await h.biscuit.connections.complete(
        connector.id,
        { code: 'fake-code', ...params, ...(state === '' ? {} : { state }) },
        { redirectUri: REDIRECT },
      )
      if (!isString(connection.account) || connection.account.trim() === '') {
        add(subject, '`identify` returned no account')
      }
      if (holdsSecret(connection, env.secretValues)) {
        add(subject, 'the connection holds a token: `identify` must not copy it into `meta`')
      }
      const credentials = await h.store.getCredentials(connection.id)
      if (!credentials || (credentials.accessToken ?? '') === '') {
        add(subject, 'no access token was stored after the round trip')
      }
      if (spec.type === 'oauth2') {
        const exchange = h.service.requestsTo('POST', spec.tokenUrl)
        if (exchange.length !== 1) {
          add(subject, `the token URL got ${exchange.length} requests, expected 1`)
        } else if (holdsSecret(exchange[0]?.url.href, env.secretValues)) {
          add(subject, 'the token request has a secret in its URL')
        }
      }
    } catch (error) {
      add(subject, `the round trip failed: ${errorText(error)}`)
    }
    finish(env, h, subject, add)
  }
}

async function checkTokenAuth(env: Env, add: Add): Promise<void> {
  const { connector } = env
  const seen = new Set<string>()
  for (const [index, spec] of connector.auth.entries()) {
    // `createWithToken` picks the first token spec of a kind.
    if (spec.type !== 'token' || seen.has(spec.kind)) continue
    seen.add(spec.kind)
    const subject = `auth[${index}] (token)`
    const h = await makeHarness(env, { connection: false })
    try {
      const connection = await h.biscuit.connections.createWithToken(connector.id, {
        caller: h.caller,
        kind: spec.kind,
        credentials: env.options.credentials ?? { accessToken: FAKE_ACCESS_TOKEN },
      })
      if (!isString(connection.account) || connection.account.trim() === '') {
        add(subject, '`identify` returned no account')
      }
      if (holdsSecret(connection, env.secretValues)) {
        add(subject, 'the connection holds a token: `identify` must not copy it into `meta`')
      }
    } catch (error) {
      add(subject, `\`identify\` failed: ${errorText(error)}`)
    }
    finish(env, h, subject, add)
  }
}

// ───────────────────────────── HTTP hygiene ─────────────────────────────

function carriesSecret(
  request: { url: URL; headers: Headers; text: string | undefined } | undefined,
  secrets: readonly string[],
): boolean {
  if (!request) return false
  return holdsSecret([request.url.href, request.headers, request.text ?? ''], secrets)
}

async function runSamples(
  env: Env,
  h: Harness,
  each: (name: string, outcome: { output?: unknown; error?: unknown }) => void,
): Promise<void> {
  for (const [name, input] of Object.entries(env.options.actionSamples ?? {})) {
    try {
      each(name, { output: await h.run(name, input) })
    } catch (error) {
      each(name, { error })
    }
  }
}

async function checkOrigin(env: Env, add: Add): Promise<void> {
  const h = await makeHarness(env)
  const subject = `${env.connector.id} HTTP client`
  const http = h.biscuit.http(h.connection)
  try {
    await http.request({ url: PROBE })
    await http.request({ url: ELSEWHERE })
  } catch (error) {
    add(subject, `the probe request failed: ${errorText(error)}`)
  }
  const [home] = h.service.requestsTo('GET', PROBE)
  if (!carriesSecret(home, env.secretValues)) {
    add(subject, '`authorize` put no credentials on a request to the base URL')
  }
  if (home && holdsSecret(home.url.href, env.secretValues)) {
    add(subject, '`authorize` put a credential in the URL. Use a header')
  }
  await runSamples(env, h, (name, outcome) => {
    if (outcome.error) add(name, `the sample input failed: ${errorText(outcome.error)}`)
  })
  finish(env, h, subject, add)
}

function refreshable(connector: Connector): { index: number; standard: boolean } | undefined {
  for (const [index, spec] of connector.auth.entries()) {
    if (spec.type === 'oauth2') return { index, standard: !isFunction(spec.refresh) }
  }
  for (const [index, spec] of connector.auth.entries()) {
    if (spec.type === 'custom' && isFunction(spec.refresh)) return { index, standard: false }
  }
  return undefined
}

async function checkRefresh(env: Env, add: Add): Promise<void> {
  const { connector } = env
  const subject = `${connector.id} HTTP client`
  const way = refreshable(connector)
  const spec = way ? connector.auth[way.index] : undefined
  const over = way
    ? {
        connection: { kind: spec?.kind ?? 'install', meta: { authIndex: way.index } },
        credentials: {
          accessToken: FAKE_ACCESS_TOKEN,
          refreshToken: FAKE_REFRESH_TOKEN,
          ...env.options.credentials,
        },
      }
    : {}

  // One 401: one refresh, then the request again.
  if (way) {
    const h = await makeHarness(env, over)
    h.service.unauthorized({ path: PROBE, times: 1 })
    try {
      await h.biscuit.http(h.connection).request({ url: PROBE })
    } catch (error) {
      add(subject, `a 401 was not repaired by a refresh: ${errorText(error)}`)
    }
    const probes = h.service.requestsTo('GET', PROBE)
    if (probes.length !== 2) {
      add(subject, `after one 401 the request was sent ${probes.length} times, expected 2`)
    }
    if (way.standard && spec?.type === 'oauth2') {
      const grants = h.service
        .requestsTo('POST', spec.tokenUrl)
        .filter(
          request => isPlainObject(request.body) && request.body.grant_type === 'refresh_token',
        )
      if (grants.length !== 1) {
        add(subject, `a 401 led to ${grants.length} refresh attempts, expected 1`)
      }
      if (probes.length === 2 && !carriesSecret(probes[1], [FAKE_REFRESHED_TOKEN])) {
        add(subject, 'the request after the refresh did not use the new token')
      }
    }
    finish(env, h, subject, add)
  }

  // A 401 that stays: NEEDS_REAUTH, and no loop.
  const h = await makeHarness(env, over)
  h.service.unauthorized({ path: PROBE, times: 50 })
  try {
    await h.biscuit.http(h.connection).request({ url: PROBE })
    add(subject, 'a 401 that stays did not fail')
  } catch (error) {
    if (!isBiscuitError(error, 'NEEDS_REAUTH')) {
      add(subject, `a 401 that stays must give NEEDS_REAUTH, got ${errorText(error)}`)
    }
    if (holdsSecret(error, env.secretValues)) add(subject, 'the NEEDS_REAUTH error holds a token')
  }
  const probes = h.service.requestsTo('GET', PROBE).length
  const most = way ? 2 : 1
  if (probes > most) add(subject, `a 401 that stays was tried ${probes} times, expected ${most}`)
  finish(env, h, subject, add)
}

async function checkLeaks(env: Env, add: Add): Promise<void> {
  // 1. The outputs of the sample inputs.
  const ok = await makeHarness(env)
  await runSamples(env, ok, (name, outcome) => {
    if (holdsSecret(outcome.output, env.secretValues)) add(name, 'the output holds a token')
    if (holdsSecret(outcome.error, env.secretValues)) add(name, 'the error holds a token')
  })
  finish(env, ok, env.connector.id, add)

  // 2. The errors, when the service echoes the credentials in a failure.
  const failing = await makeHarness(env)
  // The service echoes the credentials that it got. Core removes them from its errors.
  const used = env.options.credentials ?? { accessToken: FAKE_ACCESS_TOKEN }
  const tokens = [used.accessToken, used.refreshToken, ...Object.values(used.extra ?? {})]
    .filter(value => isString(value) && value.length >= 6)
    .join(' ')
  failing.service.fail({
    status: 400,
    times: Number.POSITIVE_INFINITY,
    body: { message: `Bad request. Credentials: ${tokens}` },
    headers: { 'x-echo-authorization': tokens },
  })
  await runSamples(env, failing, (name, outcome) => {
    if (holdsSecret(outcome.output, env.secretValues)) add(name, 'the output holds a token')
    if (holdsSecret(outcome.error, env.secretValues)) {
      add(name, 'the error holds a token, after the service echoed it in a 400 response')
    }
  })
  try {
    await failing.biscuit.http(failing.connection).request({ url: PROBE })
  } catch (error) {
    if (holdsSecret(error, env.secretValues)) {
      add(`${env.connector.id} HTTP client`, 'an UPSTREAM error holds a token')
    }
  }
}

// ───────────────────────────── webhooks ─────────────────────────────

interface Signing {
  readonly signatureHeader: string | undefined
  readonly timestamped: boolean
}

function signingOf(webhook: WebhookCheckOptions, fixture: WebhookFixture): Signing {
  const known = isString(webhook.scheme) ? WEBHOOK_SCHEMES[webhook.scheme] : undefined
  const bodyTime =
    webhook.scheme === 'linear' &&
    isPlainObject(parsed(fixture.body)) &&
    'webhookTimestamp' in (parsed(fixture.body) as object)
  return {
    signatureHeader: (webhook.signatureHeader ?? known?.signatureHeader)?.toLowerCase(),
    timestamped:
      webhook.timestamped ??
      (known?.timestampHeader !== undefined || bodyTime || !!webhook.prepareBody),
  }
}

function parsed(body: unknown): unknown {
  if (!isString(body)) return body
  try {
    return JSON.parse(body) as unknown
  } catch {
    return undefined
  }
}

function signedRequest(
  webhook: WebhookCheckOptions,
  fixture: WebhookFixture,
  over: { secret?: string; timestamp?: Date } = {},
): WebhookRequest {
  const timestamp = over.timestamp ?? new Date()
  let body = fixture.body
  if (webhook.prepareBody) {
    body = webhook.prepareBody(parsed(body), timestamp)
  } else if (webhook.scheme === 'linear') {
    // Linear puts the send time in the body. A connector refuses an old one.
    const value = parsed(body)
    if (isPlainObject(value) && 'webhookTimestamp' in value) {
      body = { ...value, webhookTimestamp: timestamp.getTime() }
    }
  }
  return webhookRequest(webhook.scheme, {
    secret: over.secret ?? webhook.secret,
    body,
    timestamp,
    ...(fixture.headers ? { headers: fixture.headers } : {}),
    ...(fixture.query ? { query: fixture.query } : {}),
  })
}

function webhookSetup(
  env: Env,
  add: Add,
): { webhook: WebhookCheckOptions; fixtures: readonly WebhookFixture[] } | undefined {
  const { webhook, webhookFixtures } = env.options
  if (!webhook || !webhookFixtures || webhookFixtures.length === 0) {
    add(
      `${env.connector.id} webhooks`,
      'the connector has `webhooks`: pass `options.webhook` and one or more `options.webhookFixtures`',
    )
    return undefined
  }
  return { webhook, fixtures: webhookFixtures }
}

async function checkSignature(env: Env, add: Add): Promise<void> {
  const setup = webhookSetup(env, add)
  const spec = env.connector.webhooks
  if (!setup || !spec) return
  const { webhook, fixtures } = setup
  const fixture = fixtures[0] as WebhookFixture
  const subject = `webhook fixture "${fixture.name}"`
  const h = await makeHarness(env)
  const context = authContext(env, h)
  const signing = signingOf(webhook, fixture)

  const good = signedRequest(webhook, fixture)
  try {
    await spec.verify(good, context)
  } catch (error) {
    add(subject, `a good signature was refused: ${errorText(error)}`)
    return
  }

  const mustRefuse = async (what: string, request: WebhookRequest): Promise<void> => {
    try {
      await spec.verify(request, context)
      add(subject, `${what} was accepted. \`verify\` must throw WEBHOOK_SIGNATURE`)
    } catch (error) {
      if (!isBiscuitError(error, 'WEBHOOK_SIGNATURE')) {
        add(subject, `${what} must give WEBHOOK_SIGNATURE, got ${errorText(error)}`)
      } else if (holdsSecret(error, env.secretValues)) {
        add(subject, `the error for ${what} holds a secret`)
      }
    }
  }

  await mustRefuse('a tampered body', { ...good, rawBody: `${good.rawBody} ` })
  await mustRefuse(
    'a signature made with another secret',
    signedRequest(webhook, fixture, { secret: `${webhook.secret}-wrong` }),
  )
  if (signing.signatureHeader === undefined) {
    add(subject, 'pass `webhook.signatureHeader`, so the suite can remove the header')
  } else {
    const headers = { ...good.headers }
    delete headers[signing.signatureHeader]
    await mustRefuse(`a request with no ${signing.signatureHeader} header`, { ...good, headers })
  }
  if (signing.timestamped) {
    const old = new Date(Date.now() - (webhook.staleSeconds ?? 3600) * 1000)
    await mustRefuse('a stale timestamp', signedRequest(webhook, fixture, { timestamp: old }))
  }

  // The same through the runtime: nothing is applied for a bad signature.
  const refused = await h.deliver({ ...good, rawBody: `${good.rawBody} ` })
  if (refused.status !== 401) {
    add(subject, `the runtime answered ${refused.status} to a tampered body, expected 401`)
  }
}

async function checkDelivery(env: Env, add: Add): Promise<void> {
  const setup = webhookSetup(env, add)
  const spec = env.connector.webhooks
  if (!setup || !spec) return
  if (!isFunction(spec.deliveryId)) return
  for (const fixture of setup.fixtures) {
    const subject = `webhook fixture "${fixture.name}"`
    const request = signedRequest(setup.webhook, fixture)
    try {
      const first = spec.deliveryId(request)
      const second = spec.deliveryId(request)
      if (first !== undefined && (!isString(first) || first === '')) {
        add(subject, '`deliveryId` must return a string that is not empty, or `undefined`')
      }
      if (first !== second) add(subject, '`deliveryId` gives two ids for one request')
      // A resend of the service has a new signature and a new timestamp, but the same event.
      if (
        signingOf(setup.webhook, fixture).timestamped &&
        !setup.webhook.prepareBody &&
        setup.webhook.scheme !== 'linear'
      ) {
        const resend = signedRequest(setup.webhook, fixture, {
          timestamp: new Date(Date.now() - 30_000),
        })
        if (spec.deliveryId(resend) !== first) {
          add(subject, '`deliveryId` changes when the service sends the event again')
        }
      }
    } catch (error) {
      add(subject, `\`deliveryId\` threw: ${errorText(error)}`)
    }
  }
}

async function checkWebhookChanges(env: Env, add: Add): Promise<void> {
  const setup = webhookSetup(env, add)
  const spec = env.connector.webhooks
  if (!setup || !spec) return
  const recordOptions = recordCheckOptions(env)
  for (const fixture of setup.fixtures) {
    const subject = `webhook fixture "${fixture.name}"`
    const request = signedRequest(setup.webhook, fixture)
    try {
      const account = spec.account(request)
      if (account !== undefined && (!isString(account) || account === '')) {
        add(subject, '`account` must return a string that is not empty, or `undefined`')
        continue
      }
      const h = await makeHarness(env, account === undefined ? {} : { connection: { account } })
      const verified = await spec.verify(request, authContext(env, h))
      if (verified && verified.response) {
        // A challenge: the service gets an answer and nothing is applied.
        finish(env, h, subject, add)
        continue
      }
      const changes = await spec.changes(request, h.context())
      if (!isArray(changes)) {
        add(subject, '`changes` must return a list')
        continue
      }
      if (changes.length < (setup.webhook.minChanges ?? 0)) {
        add(
          subject,
          `\`changes\` gave ${changes.length} changes, expected ${setup.webhook.minChanges} or more`,
        )
      }
      for (const change of changes) {
        for (const message of changeProblems(change, env.connector, recordOptions)) {
          add(subject, `${describeChange(change)}: ${message}`)
        }
      }
      if (holdsSecret(changes, env.secretValues)) add(subject, 'a change holds a token')
      const response = await h.deliver(request)
      if (response.status !== 200) {
        add(subject, `the runtime answered ${response.status} (${response.body}), expected 200`)
      }
      finish(env, h, subject, add)
    } catch (error) {
      add(subject, `the event failed: ${errorText(error)}`)
    }
  }
}

// ───────────────────────────── sync ─────────────────────────────

function recordCheckOptions(env: Env, types?: readonly string[]): RecordCheckOptions {
  return {
    ...(types ? { types } : {}),
    ...(env.options.searchableTypes ? { searchableTypes: env.options.searchableTypes } : {}),
  }
}

const refKey = (ref: RecordRef): string => JSON.stringify([ref.connector, ref.type, ref.id])

async function checkPull(env: Env, add: Add): Promise<void> {
  for (const resource of env.connector.sync ?? []) {
    const subject = `sync resource "${resource.name}"`
    const maxPages = env.options.sync?.[resource.name]?.maxPages ?? 200
    for (const type of resource.types) {
      if (!env.connector.types.some(native => native.name === type)) {
        add(subject, `the type "${type}" is not in \`connector.types\``)
      }
    }
    const h = await makeHarness(env)
    try {
      const run = await h.sync(resource.name, { maxPages })
      if (!run.done) {
        add(subject, `\`pull\` did not reach \`done: true\` in ${maxPages} pages`)
      }
      run.pages.forEach((page, index) => {
        if (!isArray(page.changes)) add(subject, `page ${index + 1}: \`changes\` must be a list`)
        if (!isBoolean(page.done)) add(subject, `page ${index + 1}: \`done\` must be a boolean`)
        if (page.cursor !== undefined && !isString(page.cursor)) {
          add(subject, `page ${index + 1}: \`cursor\` must be a string`)
        }
      })
      if (run.records.length === 0) {
        add(subject, 'the fixture pages gave no record. Add fixture data in `options.routes`')
      }
      const options = recordCheckOptions(env, resource.types)
      let reported = 0
      for (const change of run.changes) {
        for (const message of changeProblems(change, env.connector, options)) {
          if (reported++ < 20) add(subject, `${describeChange(change)}: ${message}`)
        }
      }
      if (holdsSecret(run.changes, env.secretValues)) add(subject, 'a record holds a token')
    } catch (error) {
      add(subject, `\`pull\` failed: ${errorText(error)}`)
    }
    finish(env, h, subject, add)
  }
}

async function checkResume(env: Env, add: Add): Promise<void> {
  for (const resource of env.connector.sync ?? []) {
    const subject = `sync resource "${resource.name}"`
    const settings = env.options.sync?.[resource.name]
    const maxPages = settings?.maxPages ?? 200
    try {
      const full = await (await makeHarness(env)).sync(resource.name, { maxPages })
      if (!full.done) continue // `sync.pull` reports it.
      // The cursors that lead to a next page.
      const middles = full.pages
        .map((page, index) => ({ cursor: page.cursor, index }))
        .filter(entry => entry.index < full.pages.length - 1 && isString(entry.cursor))
      if (middles.length === 0) {
        if (!settings?.singlePage) {
          add(
            subject,
            'the fixture has one page, so no middle cursor exists. Add a second page, ' +
              'or set `sync.<resource>.singlePage` when the service has no pages',
          )
        }
        continue
      }
      const middle = middles[Math.floor(middles.length / 2)] as { cursor: string; index: number }
      const keysOf = (pages: typeof full.pages): Set<string> =>
        new Set(
          pages.flatMap(page =>
            page.changes.map(change => refKey(change.op === 'upsert' ? change.record : change.ref)),
          ),
        )
      const before = keysOf(full.pages.slice(0, middle.index + 1))
      const after = keysOf(full.pages.slice(middle.index + 1))
      const all = keysOf(full.pages)

      const h = await makeHarness(env)
      const resumed = await h.sync(resource.name, { cursor: middle.cursor, maxPages })
      const got = keysOf(resumed.pages)
      if (!resumed.done) add(subject, 'the pull from a middle cursor did not reach `done: true`')
      const missing = [...after].filter(key => !got.has(key))
      if (missing.length > 0) {
        add(
          subject,
          `the pull from the cursor of page ${middle.index + 1} missed ${missing.length} records of the later pages`,
        )
      }
      const unknown = [...got].filter(key => !all.has(key))
      if (unknown.length > 0) {
        add(
          subject,
          `the pull from a middle cursor gave ${unknown.length} records that the full pull did not give`,
        )
      }
      const onlyBefore = [...before].filter(key => !after.has(key))
      if (onlyBefore.length > 0 && onlyBefore.every(key => got.has(key))) {
        add(
          subject,
          `the pull from the cursor of page ${middle.index + 1} started from the beginning: the cursor is ignored`,
        )
      }
      finish(env, h, subject, add)
    } catch (error) {
      add(subject, `the pull from a middle cursor failed: ${errorText(error)}`)
    }
  }
}

async function checkFetch(env: Env, add: Add): Promise<void> {
  for (const resource of env.connector.sync ?? []) {
    if (!isFunction(resource.fetch)) continue
    const subject = `sync resource "${resource.name}"`
    const settings = env.options.sync?.[resource.name]
    if (settings?.refetch === false) continue
    try {
      let ref = settings?.refetch
      if (!ref) {
        const run = await (
          await makeHarness(env)
        ).sync(resource.name, {
          maxPages: settings?.maxPages ?? 200,
        })
        const record = run.records.find(candidate => !candidate.deleted)
        if (record) ref = { connector: record.connector, type: record.type, id: record.id }
      }
      if (!ref) {
        add(subject, 'no record to read again. Set `sync.<resource>.refetch` to a ref')
        continue
      }
      const h = await makeHarness(env)
      const record = await resource.fetch(h.context(), ref)
      if (!record) {
        add(subject, `\`fetch\` returned nothing for ${ref.type}/${ref.id}`)
      } else {
        if (refKey(record) !== refKey(ref)) {
          add(subject, `\`fetch\` of ${ref.type}/${ref.id} returned ${record.type}/${record.id}`)
        }
        for (const message of recordProblems(
          record,
          env.connector,
          recordCheckOptions(env, resource.types),
        )) {
          add(subject, `fetch ${ref.type}/${ref.id}: ${message}`)
        }
        if (holdsSecret(record, env.secretValues)) add(subject, 'the fetched record holds a token')
        // The same through the runtime, as a `refetch` change.
        await h.biscuit.apply(h.connection, [{ op: 'refetch', ref }])
        if (!(await h.store.getRecord(h.connection.tenant, ref))) {
          add(subject, `a \`refetch\` change of ${ref.type}/${ref.id} wrote no record`)
        }
      }
      finish(env, h, subject, add)
    } catch (error) {
      add(subject, `\`fetch\` failed: ${errorText(error)}`)
    }
  }
}

// ───────────────────────────── references ─────────────────────────────

const WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads')
const { source, flags, texts } = workerData
for (const text of texts) {
  const pattern = new RegExp(source, flags)
  let count = 0
  for (let match = pattern.exec(text); match && count < 100000; match = pattern.exec(text)) {
    count += 1
    if (match[0] === '') pattern.lastIndex += 1
  }
}
parentPort.postMessage('done')
`

/** Runs a pattern over long texts in a worker thread. `false`: it did not end in time. */
export function patternEndsInTime(
  pattern: RegExp,
  texts: readonly string[],
  timeoutMs: number,
): Promise<boolean> {
  return new Promise(resolve => {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
    const worker = new Worker(WORKER_CODE, {
      eval: true,
      workerData: { source: pattern.source, flags, texts },
    })
    let settled = false
    const settle = (value: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      resolve(value)
    }
    const timer = setTimeout(() => settle(false), timeoutMs)
    worker.once('message', () => settle(true))
    worker.once('error', () => settle(true))
  })
}

/** Long texts that make a careless pattern slow. */
export function adversarialTexts(samples: readonly string[] = [], length = 30_000): string[] {
  const seeds = [
    'a',
    '0',
    '/',
    '-',
    '.',
    ' ',
    'a/',
    'a-',
    'a.',
    'aA0_-',
    'https://',
    'https://a.a/',
    '#1',
    'A-1',
    ...samples,
    ...samples.map(sample => sample.slice(0, -1)),
  ].filter(seed => seed !== '')
  const out = new Set<string>()
  for (const seed of seeds) {
    const long = seed.repeat(Math.ceil(length / seed.length)).slice(0, length)
    out.add(`${long}!`)
    out.add(`${seed}${long}\n`)
  }
  return [...out]
}

async function checkPatterns(env: Env, add: Add): Promise<void> {
  const timeout = env.options.referenceTimeoutMs ?? 2000
  const samples = (env.options.referenceSamples ?? []).map(sample => sample.text)
  const texts = adversarialTexts(samples)
  await Promise.all(
    (env.connector.references ?? []).map(async (reference, index) => {
      const subject = `references[${index}] ${String(reference.pattern)}`
      if (!(reference.pattern instanceof RegExp)) {
        add(subject, '`pattern` must be a RegExp')
        return
      }
      if (!reference.pattern.global) add(subject, 'the pattern needs the `g` flag')
      if (new RegExp(reference.pattern.source, reference.pattern.flags).test('')) {
        add(subject, 'the pattern matches the empty string')
      }
      if (!(await patternEndsInTime(reference.pattern, texts, timeout))) {
        add(
          subject,
          `the pattern did not end in ${timeout} ms on a long text: it can block the server`,
        )
      }
    }),
  )
}

function checkSamples(env: Env, add: Add): void {
  const { connector } = env
  const from: RecordRef = { connector: 'biscuit-test', type: 'text', id: 'sample' }
  for (const sample of env.options.referenceSamples ?? []) {
    const subject = `reference sample ${JSON.stringify(sample.text)}`
    let found: RecordRef[]
    try {
      found = findMentions(from, sample.text, [connector]).map(link => link.to)
    } catch (error) {
      add(subject, `\`resolve\` threw: ${errorText(error)}`)
      continue
    }
    if (sample.ref === null) {
      if (found.length > 0) {
        add(subject, `expected no ref, got ${found.map(ref => `${ref.type}/${ref.id}`).join(', ')}`)
      }
      continue
    }
    const want = refKey(sample.ref)
    if (!found.some(ref => refKey(ref) === want)) {
      const got =
        found.length === 0 ? 'nothing' : found.map(ref => `${ref.type}/${ref.id}`).join(', ')
      add(subject, `expected ${sample.ref.type}/${sample.ref.id}, got ${got}`)
    }
  }
}

// ───────────────────────────── the list ─────────────────────────────

/** The checks of a connector, in order. A check that does not apply has `skipped`. */
export function conformanceChecks(connector: Connector, options: ConformanceOptions = {}): Check[] {
  const env: Env = { connector, options, secretValues: secretValuesOf(options) }
  const skip = new Set(options.skip ?? [])
  const auth = isArray(connector?.auth) ? connector.auth : []
  const has = {
    oauth: auth.some(
      (spec, index) =>
        spec.type === 'oauth2' || (spec.type === 'custom' && options.customAuth?.[index]),
    ),
    token: auth.some(spec => spec.type === 'token'),
    webhooks: connector?.webhooks !== undefined,
    sync: (connector?.sync ?? []).length > 0,
    fetch: (connector?.sync ?? []).some(resource => isFunction(resource.fetch)),
    references: (connector?.references ?? []).length > 0,
  }

  // The checks that run the connector need a connector that the runtime accepts.
  let refused = false
  try {
    defineConnector(connector)
  } catch {
    refused = true
  }
  const STATIC = new Set<CheckId>([
    'define',
    'actions.names',
    'actions.meta',
    'actions.input',
    'actions.risk',
    'parity',
    'auth.specs',
    'references.pattern',
  ])

  const check = (
    id: CheckId,
    title: string,
    body: (add: Add) => void | Promise<void>,
    notApplicable?: string | false,
  ): Check => ({
    id,
    title,
    ...(skip.has(id)
      ? { skipped: 'in `options.skip`' }
      : notApplicable
        ? { skipped: notApplicable }
        : refused && !STATIC.has(id)
          ? { skipped: '`defineConnector` refused the connector' }
          : {}),
    async run() {
      const problems: Problem[] = []
      const add: Add = (subject, message) => {
        problems.push({ check: id, subject, message })
      }
      try {
        await body(add)
      } catch (error) {
        add(connector?.id ?? 'connector', `the check itself failed: ${errorText(error)}`)
      }
      return problems
    },
  })

  return [
    check('define', '`defineConnector` accepts the connector', add => {
      try {
        defineConnector(connector)
      } catch (error) {
        add(String(connector?.id), errorText(error))
      }
    }),
    check('actions.names', 'ids and action names are well-formed, unique and prefixed', add =>
      checkNames(connector, add),
    ),
    check('actions.meta', 'each action has a title, a useful description and a valid risk', add =>
      checkMeta(connector, options, add),
    ),
    check('actions.input', 'each input compiles as JSON Schema', add =>
      checkInputs(connector, add),
    ),
    check('actions.risk', 'no mutating or destructive action is labelled `read`', add =>
      checkRisks(connector, options, add),
    ),
    check(
      'parity',
      'each schema operation has an action or a reason to skip it (FR-3)',
      add => checkParity(connector, options, add),
      !options.schemaOperations && 'no `options.schemaOperations`',
    ),
    check('auth.specs', 'each auth spec lists its secrets', add => checkAuthSpecs(connector, add)),
    check(
      'auth.oauth',
      'an OAuth round trip works and `identify` returns an account',
      add => checkOAuth(env, add),
      !has.oauth && 'no oauth2 spec, and no `options.customAuth`',
    ),
    check(
      'auth.token',
      'a token connection works and `identify` returns an account',
      add => checkTokenAuth(env, add),
      !has.token && 'no token spec',
    ),
    check('http.origin', 'credentials go only to the origin of the connector', add =>
      checkOrigin(env, add),
    ),
    check('http.refresh', 'a 401 leads to one refresh attempt', add => checkRefresh(env, add)),
    check('http.leak', 'no error and no output holds the fake token', add => checkLeaks(env, add)),
    check(
      'webhooks.signature',
      'a good signature is accepted; a tampered body, a wrong secret, a missing header and a stale timestamp are refused',
      add => checkSignature(env, add),
      !has.webhooks && 'no webhooks',
    ),
    check(
      'webhooks.delivery',
      '`deliveryId` is stable',
      add => checkDelivery(env, add),
      !has.webhooks && 'no webhooks',
    ),
    check(
      'webhooks.changes',
      'each fixture event gives valid changes',
      add => checkWebhookChanges(env, add),
      !has.webhooks && 'no webhooks',
    ),
    check(
      'sync.pull',
      'each resource pulls its fixture pages to `done` and gives valid records',
      add => checkPull(env, add),
      !has.sync && 'no sync resources',
    ),
    check(
      'sync.resume',
      'each resource can start again from a middle cursor',
      add => checkResume(env, add),
      !has.sync && 'no sync resources',
    ),
    check(
      'sync.fetch',
      '`fetch` reads a record again for a `refetch` change',
      add => checkFetch(env, add),
      !has.fetch && 'no sync resource has `fetch`',
    ),
    check(
      'references.pattern',
      'each reference pattern has the `g` flag and is not slow on a long text',
      add => checkPatterns(env, add),
      !has.references && 'no references',
    ),
    check(
      'references.samples',
      'the sample texts resolve to the expected refs',
      add => checkSamples(env, add),
      !options.referenceSamples && 'no `options.referenceSamples`',
    ),
  ]
}

/** Runs each check that applies. Returns the result of each, with its problems. */
export async function runConformance(
  connector: Connector,
  options: ConformanceOptions = {},
): Promise<CheckResult[]> {
  const results: CheckResult[] = []
  for (const check of conformanceChecks(connector, options)) {
    results.push({
      id: check.id,
      title: check.title,
      ...(check.skipped === undefined ? {} : { skipped: check.skipped }),
      problems: check.skipped === undefined ? await check.run() : [],
    })
  }
  return results
}

/** The problems as text, one for each line: `subject: message`. */
export function formatProblems(problems: readonly Problem[], max = 40): string {
  const lines = problems.slice(0, max).map(problem => `  - ${problem.subject}: ${problem.message}`)
  if (problems.length > max) lines.push(`  … and ${problems.length - max} more`)
  return lines.join('\n')
}
