import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parity, readOpenApi, runCli } from '@biscuit-ts/codegen'
import { describe, expect, it } from 'vitest'
import { DEFAULT_NOTION_VERSION, BASE_URL, notion, variants, WEBHOOK_EVENTS } from '../src/index.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const schemaPath = join(root, 'schema', '.generated', 'notion-sdk.openapi.json')
const document = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
  info: { version: string }
  servers: { url: string }[]
  paths: Record<
    string,
    Record<
      string,
      { requestBody?: { content: Record<string, { schema: Record<string, unknown> }> } }
    >
  >
}
const report = JSON.parse(
  readFileSync(join(root, 'schema', '.generated', 'extraction-report.json'), 'utf8'),
) as {
  endpoints: number
  operations: number
  inputExtracted: number
  inputPermissive: string[]
  outputExtracted: number
  flattenedUnions: string[]
  variantsOfOneOperation: { endpoint: string; operation: string }[]
}
const sdk = join(
  process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas',
  'notion',
  'notion-sdk-js',
)
const withSdk = existsSync(sdk) ? it : it.skip
if (!existsSync(sdk))
  console.log(`SKIPPED: no Notion SDK at ${sdk}. The extraction checks did not run.`)

describe('the extracted schema', () => {
  it('covers the 83 endpoints of the SDK with real schemas', () => {
    expect(report.endpoints).toBe(83)
    expect(report.operations).toBe(82)
    expect(report.inputExtracted).toBe(82)
    expect(report.inputPermissive).toEqual([])
    expect(report.outputExtracted).toBe(82)
    // The 83rd endpoint is the event-stream form of `POST /sessions`.
    expect(report.variantsOfOneOperation.map(item => item.endpoint)).toEqual([
      'updateSessionStream',
    ])
    expect(Object.keys(variants)).toEqual(['updateSessionStream'])
    expect(report.flattenedUnions).toEqual([
      'updateSession',
      'continueThread',
      'updateBlock',
      'createComment',
      'updateComment',
      'createMeetingNote',
      'oauthToken',
      'updatePageMarkdown',
    ])
  })

  it('has the API version and the base URL of the SDK', () => {
    expect(document.info.version).toBe(DEFAULT_NOTION_VERSION)
    expect(document.servers[0]?.url).toBe(BASE_URL)
    expect(notion.headers).toEqual({ 'Notion-Version': DEFAULT_NOTION_VERSION })
    expect(notion.baseUrl).toBe(BASE_URL)
  })

  // Checked by hand against `SearchBodyParameters` in api-endpoints/search.ts.
  it('gives the search body that the SDK type states', () => {
    const body =
      document.paths['/search']!['post']!.requestBody!.content['application/json']!.schema
    expect(body).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        sort: {
          anyOf: [
            {
              type: 'object',
              properties: {
                timestamp: { type: 'string', const: 'last_edited_time' },
                direction: { type: 'string', enum: ['ascending', 'descending'] },
              },
              required: ['timestamp', 'direction'],
              additionalProperties: false,
            },
            {
              type: 'object',
              properties: { property: { type: 'string', const: 'relevance' } },
              required: ['property'],
              additionalProperties: false,
            },
          ],
        },
        query: { type: 'string' },
        start_cursor: { type: ['string', 'null'] },
        page_size: { type: 'number' },
        filter: {
          anyOf: [
            {
              type: 'object',
              properties: {
                property: { type: 'string', const: 'object' },
                value: { type: 'string', enum: ['page', 'data_source'] },
                in_trash: { type: 'boolean' },
              },
              required: ['property', 'value'],
              additionalProperties: false,
            },
            {
              type: 'object',
              properties: { in_trash: { type: 'boolean' } },
              required: ['in_trash'],
              additionalProperties: false,
            },
          ],
        },
      },
    })
  })

  // Checked by hand against `CreateCommentBodyParameters` in api-endpoints/comments.ts: a
  // union of (parent | discussion_id) and (rich_text | markdown).
  it('flattens a union body and keeps what each variant needs', () => {
    const body =
      document.paths['/comments']!['post']!.requestBody!.content['application/json']!.schema
    expect(Object.keys(body['properties'] as object).sort()).toEqual([
      'attachments',
      'discussion_id',
      'display_name',
      'markdown',
      'markdown_version',
      'parent',
      'rich_text',
    ])
    expect(body['required']).toBeUndefined()
    expect(body['anyOf']).toEqual([
      { required: ['parent', 'rich_text'] },
      { required: ['markdown', 'parent'] },
      { required: ['discussion_id', 'rich_text'] },
      { required: ['discussion_id', 'markdown'] },
    ])
  })

  withSdk('is current with the SDK files (extract --check)', () => {
    const out = execFileSync(process.execPath, [join(root, 'scripts', 'extract.ts'), '--check'], {
      encoding: 'utf8',
    })
    expect(out).toContain('current')
  })

  withSdk('lists the same webhook events as the SDK', () => {
    const text = readFileSync(join(sdk, 'api-endpoints', 'webhooks.ts'), 'utf8')
    const types = [...text.matchAll(/^\s+type: "([a-z_]+\.[a-z_.]+)"$/gm)].map(match => match[1]!)
    expect(types).toHaveLength(32)
    expect(Object.keys(WEBHOOK_EVENTS).sort()).toEqual([...types].sort())
  })
})

describe('the generated actions', () => {
  it('are current with the schema (biscuit-codegen --check)', async () => {
    const lines: string[] = []
    const code = await runCli(['--check'], {
      cwd: root,
      log: line => lines.push(line),
      error: line => lines.push(line),
    })
    expect(lines.join('\n')).toContain('82 operations, current')
    expect(code).toBe(0)
  })

  it('has an action or a skip reason for each operation of the schema', () => {
    const operations = readOpenApi(document, { connector: 'notion' })
    expect(operations).toHaveLength(82)
    const result = parity(operations, notion.actions, notion.skipped)
    expect(result.missing).toEqual([])
    expect(result.extra).toEqual([])
    expect(result.ok).toBe(true)
    expect(Object.keys(notion.skipped ?? {})).toEqual([
      'POST /oauth/token',
      'POST /oauth/revoke',
      'POST /oauth/introspect',
    ])
    const covered = new Set(notion.actions.map(action => action.operation).filter(Boolean))
    expect(covered.size).toBe(79)
  })
})
