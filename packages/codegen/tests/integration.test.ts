// End-to-end tests on the real schemas of the services. The files are not in the repo.
// They are read from BISCUIT_SCHEMAS (default /home/user/biscuit-schemas), and the Benchdog
// spec from BISCUIT_BENCHDOG_SPEC. A test is skipped, with a message, when its file is absent.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { GraphqlOperation, OperationManifest, RestOperation } from '@biscuit-ts/core'
import { buildSchema, parse, validate } from 'graphql'
import { afterAll, describe, expect, it } from 'vitest'
import {
  emitManifest,
  emitTypes,
  parity,
  parseDocument,
  readGraphql,
  readOpenApi,
} from '../src/index.js'

const SCHEMAS = process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas'
const FILES = {
  github: join(SCHEMAS, 'github/api.github.com.json'),
  slack: join(SCHEMAS, 'slack/slack_web_openapi_v2.json'),
  notion: join(SCHEMAS, 'notion/notion-openapi.json'),
  linear: join(SCHEMAS, 'linear/schema.graphql'),
  benchdog: process.env['BISCUIT_BENCHDOG_SPEC'] ?? '/home/user/ref/benchdog/spec/openapi.yaml',
}

/** `describe`, or a skipped `describe` and a message when the schema file is absent. */
function withSchema(id: keyof typeof FILES, body: (file: string) => void): void {
  const file = FILES[id]
  if (existsSync(file)) {
    describe(id, () => body(file))
    return
  }
  // Written to stderr directly: the reporter hides `console` output of a passing file.
  process.stderr.write(`SKIPPED: the ${id} integration tests. The schema file is absent: ${file}\n`)
  describe.skip(`${id} (skipped: ${file} is absent)`, () => {
    it('needs the schema file', () => undefined)
  })
}

function compiles(schemas: readonly (Record<string, unknown> | undefined)[]): string[] {
  const errors: string[] = []
  for (const schema of schemas) {
    if (!schema) continue
    try {
      // A new validator each time: two schemas can have one `$defs` name.
      new Ajv2020({ strict: false, strictSchema: true, validateFormats: false }).compile(schema)
    } catch (error) {
      errors.push(String(error))
    }
  }
  return errors
}

function everyNth<T>(list: readonly T[], n: number): T[] {
  return list.filter((_, index) => index % n === 0)
}

function expectUnique(operations: readonly OperationManifest[]): void {
  expect(new Set(operations.map(op => op.name)).size).toBe(operations.length)
  expect(new Set(operations.map(op => op.operation)).size).toBe(operations.length)
  for (const op of operations) expect(op.name).toMatch(/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_]+)+$/)
}

/** Each key of the input has a location, and each path part is a required input key. */
function expectParams(operations: readonly RestOperation[]): void {
  for (const op of operations) {
    const properties = Object.keys(op.input['properties'] as object)
    expect(Object.keys(op.params).sort(), op.name).toEqual([...properties].sort())
    const required = (op.input['required'] as string[] | undefined) ?? []
    for (const [, name] of op.path.matchAll(/\{([^}]+)\}/g)) {
      expect(op.params[name!], `${op.name} ${name}`).toBe('path')
      expect(required, op.name).toContain(name)
    }
  }
}

function count<T>(list: readonly T[], test: (item: T) => boolean): number {
  return list.filter(test).length
}

// Emitted sources, for one tsc run at the end.
const emitted = new Map<string, string>()
const timings: Record<string, Record<string, number>> = {}

function emit(id: string, operations: readonly OperationManifest[]): void {
  const started = performance.now()
  const shared = emitManifest(operations, { defs: 'shared' })
  const sharedMs = performance.now() - started
  const inline = emitManifest(operations, { defs: 'inline' })
  const typesStarted = performance.now()
  const types = emitTypes(operations)
  const typesMs = performance.now() - typesStarted
  for (const [name, source] of shared) emitted.set(`${id}/${name}`, source)
  for (const [name, source] of inline) emitted.set(`${id}-inline/${name}`, source)
  emitted.set(`${id}/types.ts`, types)
  const bytes = (files: Map<string, string>): number =>
    [...files.values()].reduce((sum, source) => sum + source.length, 0)
  timings[id] = {
    ...timings[id],
    operations: operations.length,
    sharedFiles: shared.size,
    sharedBytes: bytes(shared),
    inlineBytes: bytes(inline),
    largestSharedFile: Math.max(...[...shared.values()].map(source => source.length)),
    typesBytes: types.length,
    emitSharedMs: Math.round(sharedMs),
    emitTypesMs: Math.round(typesMs),
  }
}

function timedRead<T>(id: string, read: () => T): T {
  const started = performance.now()
  const result = read()
  timings[id] = { ...timings[id], readMs: Math.round(performance.now() - started) }
  return result
}

withSchema('github', file => {
  const warnings: string[] = []
  const ops = timedRead('github', () =>
    readOpenApi(parseDocument(readFileSync(file, 'utf8')), {
      connector: 'github',
      warn: message => warnings.push(message),
    }),
  )

  it('has 1,294 operations: 671 reads and 623 writes', () => {
    expect(ops).toHaveLength(1294)
    expect(count(ops, op => op.risk === 'read')).toBe(671)
    expect(count(ops, op => op.risk === 'write' || op.risk === 'destructive')).toBe(623)
    expect(count(ops, op => op.risk === 'destructive')).toBeGreaterThanOrEqual(198)
    expect(count(ops, op => op.risk === 'public')).toBe(0)
    expect(ops.every(op => op.generated === true && op.connector === 'github')).toBe(true)
  })

  it('has unique names, and names from the operation ids', () => {
    expectUnique(ops)
    const create = ops.find(op => op.operation === 'POST /repos/{owner}/{repo}/issues')
    expect(create?.name).toBe('github.issues.create')
    expect(create?.risk).toBe('write')
    expect(create?.params).toMatchObject({
      owner: 'path',
      repo: 'path',
      title: 'body',
      body: 'body',
    })
    expect(create?.input['required']).toEqual(['owner', 'repo', 'title'])
    expect(create?.output?.['$ref']).toBe('#/$defs/issue')
    expect(ops.find(op => op.name === 'github.issues.listForRepo')?.operation).toBe(
      'GET /repos/{owner}/{repo}/issues',
    )
  })

  it('gives each input key a location', () => expectParams(ops))

  it('finds pagination: page and per_page, or the Link header', () => {
    expect(count(ops, op => op.pagination?.style === 'page')).toBe(249)
    expect(count(ops, op => op.pagination?.style === 'link-header')).toBeGreaterThan(0)
    expect(ops.find(op => op.name === 'github.issues.listForRepo')?.pagination).toEqual({
      style: 'page',
      pageParam: 'page',
      sizeParam: 'per_page',
    })
  })

  it('warns about the two bodies that are not JSON', () => {
    expect(warnings).toHaveLength(2)
    expect(warnings.join('\n')).toContain('POST /markdown/raw')
  })

  it('writes inputs and outputs that compile as JSON Schema (a sample of 259 operations)', () => {
    const sample = everyNth(ops, 5)
    expect(sample.length).toBeGreaterThanOrEqual(200)
    expect(compiles(sample.flatMap(op => [op.input, op.output]))).toEqual([])
  }, 120_000)

  it('emits', () => {
    emit('github', ops)
    expect(timings['github']!['sharedBytes']).toBeLessThan(6_000_000)
    expect(timings['github']!['largestSharedFile']).toBeLessThan(2_500_000)
  })

  it('checks parity by operation', () => {
    const writes = ops.filter(op => op.risk !== 'read')
    expect(
      parity(
        writes,
        ops.filter(op => op.risk !== 'read'),
      ).ok,
    ).toBe(true)
    const result = parity(writes, writes.slice(2), { [writes[0]!.operation!]: 'Not needed.' })
    expect(result).toEqual({ missing: [writes[1]!.operation], extra: [], ok: false })
  })
})

withSchema('slack', file => {
  const ops = timedRead('slack', () =>
    readOpenApi(parseDocument(readFileSync(file, 'utf8')), {
      connector: 'slack',
      omitParams: ['token'],
    }),
  )

  it('has 174 operations: 80 GET reads and 94 POST writes', () => {
    expect(ops).toHaveLength(174)
    expect(count(ops, op => op.risk === 'read')).toBe(80)
    expect(count(ops, op => op.method === 'POST' && op.risk !== 'read')).toBe(94)
    expectUnique(ops)
    expectParams(ops)
  })

  it('reads Swagger 2: scopes, form encoding, no token input', () => {
    expect(ops.every(op => (op.scopes?.length ?? 0) > 0)).toBe(true)
    const post = ops.find(op => op.operation === 'POST /chat.postMessage')
    expect(post).toMatchObject({
      name: 'slack.chat.postMessage',
      encoding: 'form',
      scopes: ['chat:write:bot', 'chat:write:user'],
    })
    expect(post?.params['channel']).toBe('body')
    expect(post?.input['required']).toEqual(['channel'])
    expect(ops.some(op => 'token' in op.params)).toBe(false)
    expect(count(ops, op => op.encoding === 'form')).toBeGreaterThan(80)
    expect(ops.find(op => op.name === 'slack.conversations.list')?.pagination).toMatchObject({
      style: 'cursor',
      cursorParam: 'cursor',
      nextPath: 'response_metadata.next_cursor',
    })
  })

  it('writes inputs and outputs that compile as JSON Schema (all)', () => {
    expect(compiles(ops.flatMap(op => [op.input, op.output]))).toEqual([])
  }, 120_000)

  it('emits', () => emit('slack', ops))
})

withSchema('notion', file => {
  const ops = timedRead('notion', () =>
    readOpenApi(parseDocument(readFileSync(file, 'utf8')), {
      connector: 'notion',
      omitParams: ['Notion-Version'],
    }),
  )

  it('has 24 operations: 12 reads and 12 writes', () => {
    expect(ops).toHaveLength(24)
    expect(count(ops, op => op.risk === 'read')).toBe(12)
    expect(count(ops, op => op.risk !== 'read')).toBe(12)
    expect(count(ops, op => op.risk === 'destructive')).toBe(1)
    expectUnique(ops)
    expectParams(ops)
    expect(ops.some(op => 'Notion-Version' in op.params)).toBe(false)
  })

  it('writes inputs and outputs that compile as JSON Schema (all)', () => {
    expect(compiles(ops.flatMap(op => [op.input, op.output]))).toEqual([])
  })

  it('emits', () => emit('notion', ops))
})

withSchema('benchdog', file => {
  const text = readFileSync(file, 'utf8')
  const ops = timedRead('benchdog', () => readOpenApi(text, { connector: 'benchdog', file }))

  it('has one operation for each method of each path in the YAML file', () => {
    const paths = (parseDocument(text) as { paths: Record<string, Record<string, unknown>> }).paths
    const methods = Object.values(paths).flatMap(item =>
      Object.keys(item).filter(key => ['get', 'put', 'post', 'patch', 'delete'].includes(key)),
    )
    expect(ops).toHaveLength(methods.length)
    expect(ops.length).toBeGreaterThan(20)
    expect(count(ops, op => op.risk === 'read')).toBe(count(methods, method => method === 'get'))
    expectUnique(ops)
    expectParams(ops)
  })

  it('follows a $ref to another file (OpenAPI 3.1)', () => {
    const flag = ops.find(op => op.operation === 'GET /environments/{env}/flags/{key}')
    expect(flag?.name).toBe('benchdog.flags.getFlag')
    expect(flag?.output?.['$ref']).toBe('#/$defs/flag')
    expect(Object.keys(flag?.output?.['$defs'] as object)).toContain('flag.expression')
  })

  it('writes inputs and outputs that compile as JSON Schema (all)', () => {
    expect(compiles(ops.flatMap(op => [op.input, op.output]))).toEqual([])
  })

  it('emits', () => emit('benchdog', ops))
})

withSchema('linear', file => {
  const sdl = readFileSync(file, 'utf8')
  const ops: GraphqlOperation[] = timedRead('linear', () =>
    readGraphql(sdl, { connector: 'linear' }),
  )

  it('has 167 queries and 351 mutations', () => {
    expect(count(ops, op => op.operationType === 'query')).toBe(167)
    expect(count(ops, op => op.operationType === 'mutation')).toBe(351)
    expect(count(ops, op => op.risk === 'read')).toBe(167)
    expect(count(ops, op => op.risk === 'public')).toBe(0)
    // 5 deprecated queries and 12 deprecated mutations, counted with `@deprecated` in the SDL.
    expect(count(ops, op => op.deprecated === true)).toBe(17)
    expectUnique(ops)
  })

  it('names the actions and finds the 60 connections', () => {
    const byField = new Map(ops.map(op => [op.operation, op]))
    expect(byField.get('Mutation.issueCreate')?.name).toBe('linear.issue.create')
    expect(byField.get('Mutation.issueDelete')?.risk).toBe('destructive')
    expect(byField.get('Query.issues')?.name).toBe('linear.issues.list')
    expect(byField.get('Query.issue')?.name).toBe('linear.issue.get')
    expect(count(ops, op => op.pagination?.style === 'cursor')).toBe(60)
    expect(byField.get('Query.issues')?.document).toContain(
      'pageInfo {\n      hasNextPage\n      endCursor',
    )
  })

  it('writes documents that parse and validate against the SDL (all 518)', () => {
    const schema = buildSchema(sdl)
    const failures: string[] = []
    for (const op of ops) {
      const errors = validate(schema, parse(op.document))
      if (errors.length > 0) failures.push(`${op.name}: ${errors[0]!.message}`)
    }
    expect(failures).toEqual([])
  }, 120_000)

  it('writes inputs and outputs that compile as JSON Schema (a sample of 259 operations)', () => {
    const sample = everyNth(ops, 2)
    expect(sample.length).toBeGreaterThanOrEqual(200)
    expect(compiles(sample.flatMap(op => [op.input, op.output]))).toEqual([])
  }, 180_000)

  it('emits', () => emit('linear', ops))
})

describe('emitted TypeScript', () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const coreTypes = resolve(here, '../../core/dist/index.d.ts')

  it.skipIf(!existsSync(FILES.github))(
    'loads: the shared GitHub modules give the same data as the reader',
    async () => {
      const ops = readOpenApi(parseDocument(readFileSync(FILES.github, 'utf8')), {
        connector: 'github',
      })
      const dir = mkdtempSync(join(tmpdir(), 'biscuit-codegen-load-'))
      for (const [name, source] of emitManifest(ops, { defs: 'shared', importExtension: '.ts' })) {
        writeFileSync(join(dir, name), source)
      }
      const module = (await import(pathToFileURL(join(dir, 'index.ts')).href)) as {
        operations: OperationManifest[]
      }
      expect(module.operations).toHaveLength(1294)
      // The index holds the groups one after the other, so compare by name.
      const byName = (a: OperationManifest, b: OperationManifest): number =>
        a.name < b.name ? -1 : 1
      expect([...module.operations].sort(byName)).toEqual([...ops].sort(byName))
    },
    120_000,
  )

  it('typechecks with tsc, and the action map types an input', context => {
    if (emitted.size === 0) {
      process.stderr.write('SKIPPED: the tsc test. No schema file was present.\n')
      context.skip()
    }
    if (!existsSync(coreTypes)) {
      throw new Error(`Build @biscuit-ts/core first: ${coreTypes} is absent.`)
    }
    const dir = mkdtempSync(join(tmpdir(), 'biscuit-codegen-tsc-'))
    for (const [name, source] of emitted) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), source)
    }
    if (emitted.has('github/types.ts')) {
      writeFileSync(
        join(dir, 'usage.ts'),
        [
          `import type { ActionMap } from './github/types.js'`,
          `import { operations } from './github/index.js'`,
          `type Input = ActionMap['github.issues.create']['input']`,
          `export const good: Input = { owner: 'o', repo: 'r', title: 't', labels: ['bug'] }`,
          `// @ts-expect-error: title is required`,
          `export const bad: Input = { owner: 'o', repo: 'r' }`,
          `// @ts-expect-error: labels is a list`,
          `export const worse: Input = { owner: 'o', repo: 'r', title: 't', labels: 1 }`,
          `export const login: string = ({} as ActionMap['github.users.getAuthenticated']['output']).login`,
          `export const names: string[] = operations.map(operation => operation.name)`,
          '',
        ].join('\n'),
      )
    }
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'bundler',
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          types: [],
          paths: { '@biscuit-ts/core': [coreTypes] },
        },
        include: ['**/*.ts'],
      }),
    )
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
    const started = performance.now()
    let output = ''
    try {
      execFileSync(process.execPath, [tsc, '-p', dir], { encoding: 'utf8', stdio: 'pipe' })
    } catch (error) {
      output = String((error as { stdout?: string }).stdout).slice(0, 4000)
    }
    timings['tsc'] = { files: emitted.size, ms: Math.round(performance.now() - started) }
    expect(output).toBe('')
  }, 300_000)
})

afterAll(() => {
  if (process.env['BISCUIT_CODEGEN_REPORT']) {
    writeFileSync(process.env['BISCUIT_CODEGEN_REPORT'], JSON.stringify(timings, null, 2))
  }
})
