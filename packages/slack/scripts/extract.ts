// Builds the Slack schema of the connector from the official SDK source.
//
//   node scripts/extract.ts            writes the files
//   node scripts/extract.ts --check    writes nothing, fails when a file on disk is stale
//
// Inputs (in $BISCUIT_SCHEMAS/slack, default /home/user/biscuit-schemas/slack):
//   node-slack-sdk-web-api/   @slack/web-api 8.7.0: methods.ts and the request/response types
//   slack_web_openapi_v2.json the last official OpenAPI file (2020): scopes and HTTP verbs
// Outputs:
//   schema/.generated/web-api.openapi.json  one POST operation for each SDK method
//   data/methods.json                       the audit table: access, risk, scopes, schema source
//   src/.generated/skipped.ts               the methods with no action, and why
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'
import { adminScopeByRule, classify, SKIPPED } from './lib/classify.ts'
import { Sdk, Unsupported, type Schema } from './lib/sdk.ts'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const schemas = resolve(process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas', 'slack')
const sdkDir = join(schemas, 'node-slack-sdk-web-api')
const swaggerPath = join(schemas, 'slack_web_openapi_v2.json')
const openapiOut = join(packageDir, 'schema/.generated/web-api.openapi.json')
const tableOut = join(packageDir, 'data/methods.json')
const skippedOut = join(packageDir, 'src/.generated/skipped.ts')

export const SDK_VERSION = '8.7.0'
/** Keys that are not part of the input: the token is the credential of the connection. */
const OMIT = new Set(['token'])
/** Methods that only a user token can call. From the Slack docs, unverified. */
const USER_ONLY = /^(admin\.|search\.)/

interface SwaggerOperation {
  readonly verb: 'GET' | 'POST'
  readonly scopes: readonly string[]
}

function readSwagger(): Map<string, SwaggerOperation> {
  const document = JSON.parse(readFileSync(swaggerPath, 'utf8')) as {
    paths: Record<string, Record<string, { security?: Record<string, string[]>[] }>>
  }
  const out = new Map<string, SwaggerOperation>()
  for (const [path, item] of Object.entries(document.paths)) {
    for (const verb of ['get', 'post'] as const) {
      const operation = item[verb]
      if (!operation) continue
      const scopes = [
        ...new Set((operation.security ?? []).flatMap(entry => Object.values(entry).flat())),
      ]
      // `none` is how the file marks a method that needs no scope.
      out.set(path.slice(1), {
        verb: verb === 'get' ? 'GET' : 'POST',
        scopes: scopes.filter(scope => scope !== 'none'),
      })
    }
  }
  return out
}

export interface MethodRow {
  method: string
  /** `action`: a generated action. `skipped`: no action, with the reason. */
  status: 'action' | 'skipped'
  skipReason?: string
  admin: boolean
  inSwagger2020: boolean
  access: 'read' | 'write'
  accessSource: string
  risk: string
  riskSource: string
  note?: string
  scopes: string[]
  /** `swagger`: the 2020 file. `rule`: the admin naming pattern, unverified. `none`: unknown. */
  scopeSource: 'swagger' | 'rule' | 'none'
  identities?: ('user' | 'install')[]
  /** `extracted`: from the SDK types. `fallback`: a permissive schema, with the reason. */
  inputSchema: 'extracted' | 'fallback'
  inputFallbackReason?: string
  /** Keys of the SDK type that JSON cannot hold (a `Buffer`). The action does not take them. */
  inputDroppedKeys?: string[]
  outputMissingReason?: string
  outputSchema: 'extracted' | 'none'
  pagination?: 'cursor' | 'page'
}

export interface Extracted {
  openapi: string
  table: string
  skipped: string
  rows: MethodRow[]
}

function firstSentence(text: string): string {
  const match = /^(.+?[.!?])(\s|$)/.exec(text)
  const sentence = (match?.[1] ?? text).replace(/[.!?]$/, '')
  return sentence.length > 90 ? `${sentence.slice(0, 87)}...` : sentence
}

export async function extract(): Promise<Extracted> {
  const sdk = new Sdk(sdkDir, packageDir)
  const swagger = readSwagger()
  // `files.uploadV2` is a helper of the SDK that makes three HTTP calls. It is not a Slack
  // method and not in the 324. `src/upload.ts` has a hand-written action for it.
  const methods = sdk
    .methods()
    .filter(item => !item.composite)
    .sort((a, b) => (a.method < b.method ? -1 : a.method > b.method ? 1 : 0))
  const listed = readFileSync(join(sdkDir, 'method-list.txt'), 'utf8').trim().split('\n').sort()
  const found = methods.map(item => item.method)
  if (JSON.stringify(listed) !== JSON.stringify(found)) {
    const missing = listed.filter(name => !found.includes(name))
    const extra = found.filter(name => !listed.includes(name))
    throw new Error(
      `methods.ts and method-list.txt differ. Missing: ${missing.join(', ')}. Extra: ${extra.join(', ')}.`,
    )
  }

  const rows: MethodRow[] = []
  const paths: Record<string, unknown> = {}
  const used: unknown[] = []

  for (const item of methods) {
    const { method } = item
    const inSwagger = swagger.get(method)
    const kind = classify(method, inSwagger?.verb)
    const admin = method.startsWith('admin.')

    let input: Schema
    let inputFallbackReason: string | undefined
    const argsTypes = sdk.argsTypesOf(item.argsType)
    let dropped: { key: string; required: boolean; reason: string }[] = []
    try {
      if (!argsTypes) throw new Unsupported(`the type ${item.argsType} is not exported`)
      const flat = sdk.flatObject(argsTypes, OMIT)
      input = flat.schema
      dropped = flat.dropped
    } catch (error) {
      if (!(error instanceof Unsupported)) throw error
      inputFallbackReason = error.message
      input = {
        type: 'object',
        additionalProperties: true,
        description:
          'The arguments of the method, as the Slack docs list them. The schema could not be ' +
          `read from the SDK types (${error.message}).`,
      }
    }

    let output: Schema | undefined
    let outputReason: string | undefined
    const responseType = sdk.responseTypeOf(item.responseType)
    if (responseType) {
      sdk.lenient = true
      try {
        output = sdk.schema(responseType, 0)
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error
        outputReason = error.message
      } finally {
        sdk.lenient = false
      }
    } else outputReason = `the type ${item.responseType} is not exported`
    // A required key that JSON cannot hold: the action cannot make the call at all.
    const binary = dropped.filter(entry => entry.required).map(entry => entry.key)
    const skipReason =
      SKIPPED[method] ??
      (binary.length > 0
        ? `Needs a binary multipart upload: the key \`${binary.join('`, `')}\` is a Buffer or a Stream in the SDK.`
        : undefined)

    const properties = (input['properties'] ?? {}) as Record<string, Schema>
    let pagination: MethodRow['pagination']
    let paginationSpec: Schema | undefined
    if ('page' in properties && 'count' in properties) {
      // `search.*` and `files.*` take both. The page style needs no start cursor.
      pagination = 'page'
      paginationSpec = { style: 'page', pageParam: 'page', sizeParam: 'count' }
    } else if ('cursor' in properties) {
      const top = responseType
        ? sdk.checker.getPropertiesOfType(responseType).some(prop => prop.name === 'next_cursor')
        : false
      pagination = 'cursor'
      paginationSpec = {
        style: 'cursor',
        cursorParam: 'cursor',
        nextPath: top ? 'next_cursor' : 'response_metadata.next_cursor',
      }
    }

    let scopes = [...(inSwagger?.scopes ?? [])]
    let scopeSource: MethodRow['scopeSource'] = scopes.length > 0 ? 'swagger' : 'none'
    if (admin && scopes.length === 0) {
      const scope = adminScopeByRule(method, kind.access)
      if (scope) {
        scopes = [scope]
        scopeSource = 'rule'
      }
    }
    const identities: MethodRow['identities'] = USER_ONLY.test(method) ? ['user'] : undefined

    const row: MethodRow = {
      method,
      status: skipReason ? 'skipped' : 'action',
      ...(skipReason ? { skipReason } : {}),
      admin,
      inSwagger2020: Boolean(inSwagger),
      access: kind.access,
      accessSource: kind.accessSource,
      risk: kind.risk,
      riskSource: kind.riskSource,
      ...(kind.note ? { note: kind.note } : {}),
      scopes,
      scopeSource,
      ...(identities ? { identities } : {}),
      inputSchema: inputFallbackReason ? 'fallback' : 'extracted',
      ...(inputFallbackReason ? { inputFallbackReason } : {}),
      ...(dropped.length > 0 ? { inputDroppedKeys: dropped.map(entry => entry.key) } : {}),
      outputSchema: output ? 'extracted' : 'none',
      ...(outputReason ? { outputMissingReason: outputReason } : {}),
      ...(pagination ? { pagination } : {}),
    }
    rows.push(row)

    const description = item.description ?? `Calls the Slack method ${method}.`
    const operation = {
      operationId: method,
      tags: [method.split('.')[0]],
      summary: firstSentence(description),
      description: `${description} Slack method: \`${method}\`.`,
      ...(item.docs ? { externalDocs: { url: item.docs } } : {}),
      ...(item.deprecated ? { deprecated: true } : {}),
      requestBody: {
        required: !item.optionalArgs,
        content: { 'application/x-www-form-urlencoded': { schema: input } },
      },
      responses: {
        '200': {
          description: 'Slack answers 200 also for a failure: then `ok` is `false`.',
          ...(output ? { content: { 'application/json': { schema: output } } } : {}),
        },
      },
      ...(scopes.length > 0 ? { security: [{ slackAuth: scopes }] } : {}),
      'x-biscuit': {
        status: row.status,
        ...(skipReason ? { skipReason } : {}),
        risk: kind.risk,
        admin,
        ...(identities ? { identities } : {}),
        ...(paginationSpec ? { pagination: paginationSpec } : {}),
        inputSchema: row.inputSchema,
        scopeSource,
      },
    }
    used.push(operation)
    paths[`/${method}`] = { post: operation }
  }

  const allScopes = [...new Set(rows.flatMap(row => row.scopes))].sort()
  const document = {
    openapi: '3.1.0',
    info: {
      title: 'Slack Web API (extracted from @slack/web-api)',
      version: SDK_VERSION,
      description:
        'Written by packages/slack/scripts/extract.ts from the TypeScript types of the official ' +
        'Node SDK (MIT). Slack publishes no current OpenAPI file. Do not edit by hand.',
      license: { name: 'MIT' },
    },
    servers: [{ url: 'https://slack.com/api' }],
    paths,
    components: {
      securitySchemes: {
        slackAuth: {
          type: 'oauth2',
          flows: {
            authorizationCode: {
              authorizationUrl: 'https://slack.com/oauth/v2/authorize',
              tokenUrl: 'https://slack.com/api/oauth.v2.access',
              scopes: Object.fromEntries(allScopes.map(scope => [scope, scope])),
            },
          },
        },
      },
      schemas: sdk.closure(used),
    },
  }
  const options = (await prettier.resolveConfig(tableOut)) ?? {}
  const table = await prettier.format(
    JSON.stringify({
      $comment:
        'Written by scripts/extract.ts. The audit table of each Slack method. To change a row, ' +
        'edit scripts/lib/classify.ts and run the extract script.',
      sdk: `@slack/web-api ${SDK_VERSION}`,
      methods: rows,
    }),
    { ...options, parser: 'json' },
  )
  const skippedRows = rows.filter(row => row.status === 'skipped')
  const skipped = [
    '// Written by scripts/extract.ts of @biscuit-ts/slack. Do not edit.',
    '',
    '/** The Slack methods with no action, by parity id, and the reason. */',
    'export const skippedMethods: Readonly<Record<string, string>> = {',
    ...skippedRows.map(
      row => `  ${JSON.stringify(`POST /${row.method}`)}: ${JSON.stringify(row.skipReason)},`,
    ),
    '}',
    '',
  ].join('\n')
  return { openapi: `${JSON.stringify(document, null, 1)}\n`, table, skipped, rows }
}

function summary(rows: readonly MethodRow[]): string {
  const count = (test: (row: MethodRow) => boolean): number => rows.filter(test).length
  const risks = ['read', 'write', 'public', 'destructive'].map(
    risk => `${risk} ${count(row => row.status !== 'skipped' && row.risk === risk)}`,
  )
  return [
    `${rows.length} methods`,
    `input schema: ${count(row => row.inputSchema === 'extracted')} extracted, ` +
      `${count(row => row.inputSchema === 'fallback')} fallback`,
    `output schema: ${count(row => row.outputSchema === 'extracted')} extracted`,
    `skipped ${count(row => row.status === 'skipped')}`,
    `risk of the actions: ${risks.join(', ')}`,
  ].join('\n')
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check')
  const result = await extract()
  const files: [string, string][] = [
    [openapiOut, result.openapi],
    [tableOut, result.table],
    [skippedOut, result.skipped],
  ]
  const stale = files.filter(
    ([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text,
  )
  if (check) {
    for (const [path] of stale) console.error(`stale: ${path}`)
    if (stale.length > 0) process.exitCode = 1
    else console.log('The extracted Slack schema is current.')
    return
  }
  for (const [path, text] of stale) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  console.log(summary(result.rows))
  console.log(`${stale.length} file(s) written`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
