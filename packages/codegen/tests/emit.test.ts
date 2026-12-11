// Unit tests of the emitters and the parity check, on hand-made schemas.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { OperationManifest } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import {
  emitManifest,
  emitTypes,
  GENERATED_HEADER,
  parity,
  readGraphql,
  readOpenApi,
} from '../src/index.js'

const user = {
  type: 'object',
  properties: {
    login: { type: 'string', description: 'The login */ of the user.' },
    manager: { $ref: '#/components/schemas/user' },
    'odd-key': { type: 'integer', nullable: true },
  },
  required: ['login'],
}
const document = {
  openapi: '3.0.3',
  info: { title: 't', version: '1' },
  components: {
    schemas: {
      user,
      team: { type: 'object', properties: { lead: { $ref: '#/components/schemas/user' } } },
    },
  },
  paths: {
    '/users/{login}': {
      get: {
        operationId: 'users/get',
        parameters: [{ name: 'login', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: '',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/user' } } },
          },
        },
      },
      patch: {
        operationId: 'users/update',
        parameters: [{ name: 'login', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  role: { type: 'string', enum: ['admin', 'member'] },
                  tags: { type: 'array', items: { type: 'string' } },
                  manager: { $ref: '#/components/schemas/user' },
                  settings: { type: 'object', additionalProperties: { type: 'boolean' } },
                  either: {
                    oneOf: [
                      { type: 'string' },
                      { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
                    ],
                  },
                },
                required: ['role'],
              },
            },
          },
        },
        responses: {
          '200': {
            description: '',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/user' } } },
          },
        },
      },
    },
    '/teams': {
      get: {
        operationId: 'teams/list',
        responses: {
          '200': {
            description: '',
            content: {
              'application/json': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/team' } },
              },
            },
          },
        },
      },
      delete: { operationId: 'teams/delete-all', responses: { '204': { description: '' } } },
    },
  },
}
const ops = readOpenApi(document, { connector: 'acme' })

async function load(files: Map<string, string>): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), 'biscuit-codegen-'))
  for (const [name, source] of files) writeFileSync(join(dir, name), source)
  return (await import(pathToFileURL(join(dir, 'index.ts')).href)) as Record<string, unknown>
}

describe('emitManifest', () => {
  it('writes one module for each group, and an index', () => {
    const files = emitManifest(ops, { defs: 'inline' })
    expect([...files.keys()].sort()).toEqual(['index.ts', 'teams.ts', 'users.ts'])
    for (const source of files.values()) expect(source.startsWith(GENERATED_HEADER)).toBe(true)
    expect(files.get('users.ts')).toContain('export const users: readonly OperationManifest[] = [')
    expect(files.get('users.ts')).toContain(
      "import type { OperationManifest } from '@biscuit-ts/core'",
    )
    expect(files.get('index.ts')).toContain("import { users } from './users.js'")
    expect(files.get('index.ts')).toContain('export const operations: readonly OperationManifest[]')
  })

  it('gives the same data back when the modules load, inline and shared', async () => {
    for (const defs of ['inline', 'shared'] as const) {
      const files = emitManifest(ops, { defs, importExtension: '.ts' })
      expect(files.has('defs.ts')).toBe(defs === 'shared')
      const module = await load(files)
      expect(module['operations']).toEqual(ops)
      expect(module['teams']).toEqual(ops.filter(op => op.name.startsWith('acme.teams.')))
    }
  })

  it('holds each shared definition once in shared mode', () => {
    const files = emitManifest(ops, { defs: 'shared' })
    const all = [...files.values()].join('\n')
    expect(all.split('"The login */ of the user."').length - 1).toBe(1)
    expect(files.get('users.ts')).toContain('"$defs":defs("user")')
    expect(files.get('teams.ts')).toContain('"$defs":defs("team")')
    const inline = [...emitManifest(ops, { defs: 'inline' }).values()].join('\n')
    expect(inline.split('"The login */ of the user."').length - 1).toBe(4)
  })

  it('picks inline for a small manifest in auto mode, and shared above the limit', () => {
    expect(emitManifest(ops).has('defs.ts')).toBe(false)
    expect(emitManifest(ops, { sharedAbove: 100 }).has('defs.ts')).toBe(true)
  })

  it('splits a large group into parts, and the data stays the same', async () => {
    const files = emitManifest(ops, { maxFileBytes: 600, importExtension: '.ts', defs: 'shared' })
    expect([...files.keys()]).toContain('users.1.ts')
    expect([...files.keys()]).toContain('users.2.ts')
    expect(files.get('users.ts')).toContain('[...part1, ...part2]')
    expect((await load(files))['operations']).toEqual(ops)
  })

  it('takes the group from the option, and keeps file and export names safe', async () => {
    const files = emitManifest(ops, {
      importExtension: '.ts',
      group: op => (op.risk === 'read' ? 'index' : 'delete'),
    })
    expect([...files.keys()].sort()).toEqual(['delete.ts', 'index-2.ts', 'index.ts'])
    const module = await load(files)
    expect(module['_delete']).toHaveLength(2)
    expect(module['_index']).toHaveLength(2)
  })

  it('adds types.ts when asked', () => {
    const files = emitManifest(ops, { types: true })
    expect(files.get('types.ts')).toContain('export interface ActionMap {')
    expect(files.get('index.ts')).toContain("export type * from './types.js'")
  })

  it('writes GraphQL operations too', async () => {
    const graphql = readGraphql(
      'type Query { user(id: ID!): User } type User { id: ID! name: String } input F { a: F } type Mutation { userUpdate(f: F): User }',
      { connector: 'gq' },
    )
    const module = await load(emitManifest(graphql, { importExtension: '.ts', defs: 'shared' }))
    expect(module['operations']).toEqual(graphql)
  })
})

describe('emitTypes', () => {
  const types = emitTypes(ops)

  it('writes an input and an output type for each action, and the map', () => {
    expect(types).toContain('export interface AcmeUsersGetInput {\n  login: string\n}')
    expect(types).toContain('export type AcmeUsersGetOutput = User\n')
    expect(types).toContain('export type AcmeTeamsListOutput = Array<Team>\n')
    expect(types).toContain(
      '  "acme.users.get": { input: AcmeUsersGetInput; output: AcmeUsersGetOutput }\n',
    )
    expect(types).toContain(
      '  "acme.teams.deleteAll": { input: AcmeTeamsDeleteAllInput; output: unknown }\n',
    )
  })

  it('writes each shared definition once, with safe keys and comments', () => {
    expect(types.split('export interface User {').length - 1).toBe(1)
    expect(types).toContain('  /** The login *\\/ of the user. */\n  login: string\n')
    expect(types).toContain('  manager?: User\n')
    expect(types).toContain('  "odd-key"?: number | null\n')
  })

  it('maps enums, lists, maps, unions and required', () => {
    expect(types).toContain('  role: "admin" | "member"\n')
    expect(types).toContain('  tags?: Array<string>\n')
    expect(types).toContain('  settings?: { [key: string]: boolean }\n')
    expect(types).toContain('  either?: string | {\n    id: number\n  }\n')
  })

  it('can leave the comments out, and rename the map', () => {
    const plain = emitTypes(ops, { comments: false, mapName: 'AcmeActions' })
    expect(plain).not.toContain('/** The login')
    expect(plain).toContain('export interface AcmeActions {')
  })

  it('gives two types to one definition name with two contents', () => {
    const other = readOpenApi(
      {
        openapi: '3.0.3',
        paths: {
          '/x': {
            get: {
              operationId: 'x/get',
              responses: {
                '200': {
                  description: '',
                  content: {
                    'application/json': { schema: { $ref: '#/components/schemas/user' } },
                  },
                },
              },
            },
          },
        },
        components: { schemas: { user: { type: 'string' } } },
      },
      { connector: 'acme' },
    )
    const mixed = emitTypes([...ops, ...other])
    expect(mixed).toContain('export interface User {')
    expect(mixed).toContain('export type User_2 = string\n')
    expect(mixed).toContain('export type AcmeXGetOutput = User_2\n')
  })
})

describe('parity', () => {
  const schema: OperationManifest[] = ops

  it('is ok when each schema operation has an action or a skip', () => {
    const actions = schema.filter(op => op.operation !== 'DELETE /teams')
    expect(parity(schema, actions, { 'DELETE /teams': 'Too dangerous.' })).toEqual({
      missing: [],
      extra: [],
      ok: true,
    })
    const byHand: { name: string; operation?: string } = { name: 'by hand' }
    expect(parity(schema, [...schema, byHand])).toEqual({
      missing: [],
      extra: [],
      ok: true,
    })
  })

  it('lists the missing and the extra operations', () => {
    const actions = [...schema.slice(1), { operation: 'GET /gone' }]
    expect(parity(schema, actions, ['PUT /also-gone'])).toEqual({
      missing: ['GET /users/{login}'],
      extra: ['GET /gone', 'PUT /also-gone'],
      ok: false,
    })
  })

  it('takes plain ids', () => {
    expect(parity(['Query.a', 'Mutation.b'], [{ operation: 'Query.a' }]).missing).toEqual([
      'Mutation.b',
    ])
  })
})
