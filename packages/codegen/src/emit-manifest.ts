import type { JsonSchema, OperationManifest } from '@biscuit-ts/core'
import { DefRegistry, defsOf, directRefs, withoutDefs } from './defs.js'
import { emitTypes } from './emit-types.js'
import { GENERATED_HEADER } from './header.js'
import { identifier, unique, words } from './util.js'

export interface EmitManifestOptions {
  /**
   * Where shared `$defs` go.
   * - `inline`: each schema holds its own `$defs`. Each file is plain data.
   * - `shared`: `defs.ts` holds each definition once, and a schema gets its `$defs` from it.
   * - `auto` (default): `shared` when the inline definitions are more than `sharedAbove` bytes.
   */
  readonly defs?: 'inline' | 'shared' | 'auto'
  /** The limit for `auto`, in bytes. Default 262144. */
  readonly sharedAbove?: number
  /** A group with more source than this splits into parts. Default 1048576. */
  readonly maxFileBytes?: number
  /** The extension of relative imports. Default `.js`. */
  readonly importExtension?: string
  /** The group of an action: its file and its export. Default: the second part of the name. */
  readonly group?: (operation: OperationManifest) => string
  /** Also write `types.ts` (see `emitTypes`). Default `false`. */
  readonly types?: boolean
}

const KEYS = [
  'kind',
  'name',
  'connector',
  'title',
  'description',
  'risk',
  'operation',
  'generated',
  'deprecated',
  'identities',
  'scopes',
  'method',
  'path',
  'params',
  'encoding',
  'bodyKey',
  'operationType',
  'field',
  'document',
  'pagination',
  'input',
  'output',
]

function fileName(group: string): string {
  return (
    words(group)
      .map(word => word.toLowerCase())
      .join('-') || 'operations'
  )
}

/**
 * Writes the manifest as TypeScript modules: one module for each group (the second part of
 * the action name), `index.ts`, and `defs.ts` when definitions are shared.
 * Returns file name -> source. It does not touch the disk.
 */
export function emitManifest(
  operations: readonly OperationManifest[],
  options: EmitManifestOptions = {},
): Map<string, string> {
  const extension = options.importExtension ?? '.js'
  const maxBytes = options.maxFileBytes ?? 1_048_576
  const files = new Map<string, string>()

  const registry = new DefRegistry()
  const whole = new Set<JsonSchema>()
  for (const operation of operations) {
    for (const schema of [operation.input, operation.output]) {
      if (schema && !registry.registerAll(schema)) whole.add(schema)
    }
  }
  let inlineBytes = 0
  for (const def of registry.byName.values()) inlineBytes += def.json.length * def.uses
  const mode = options.defs ?? 'auto'
  const shared =
    registry.byName.size > 0 &&
    (mode === 'shared' || (mode === 'auto' && inlineBytes > (options.sharedAbove ?? 262_144)))

  const schemaSource = (schema: JsonSchema, state: { uses: boolean }): string => {
    if (!shared || whole.has(schema) || Object.keys(defsOf(schema)).length === 0) {
      return JSON.stringify(schema)
    }
    state.uses = true
    const body = JSON.stringify(withoutDefs(schema))
    const roots = [...directRefs(schema)].sort().map(name => JSON.stringify(name))
    const defs = `"$defs":defs(${roots.join(',')})`
    return body === '{}' ? `{${defs}}` : `${body.slice(0, -1)},${defs}}`
  }

  const operationSource = (operation: OperationManifest, state: { uses: boolean }): string => {
    const record = operation as unknown as Record<string, unknown>
    const keys = [...KEYS, ...Object.keys(record).filter(key => !KEYS.includes(key))]
    const lines: string[] = []
    for (const key of keys) {
      const value = record[key]
      if (value === undefined) continue
      const source =
        key === 'input' || key === 'output'
          ? schemaSource(value as JsonSchema, state)
          : JSON.stringify(value)
      lines.push(`    ${key}: ${source},`)
    }
    return `  {\n${lines.join('\n')}\n  },\n`
  }

  // Groups, in the order of their first operation.
  const groups = new Map<string, OperationManifest[]>()
  for (const operation of operations) {
    const group = options.group?.(operation) ?? operation.name.split('.')[1] ?? 'operations'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(operation)
  }

  const usedFiles = new Set(['index', 'defs', 'types'])
  const usedExports = new Set<string>()
  const exports: { file: string; name: string }[] = []
  const moduleSource = (name: string, sources: readonly string[], uses: boolean): string =>
    `${GENERATED_HEADER}\n` +
    `import type { OperationManifest } from '@biscuit-ts/core'\n` +
    (uses ? `import { defs } from './defs${extension}'\n` : '') +
    `\nexport const ${name}: readonly OperationManifest[] = [\n${sources.join('')}]\n`

  for (const [group, list] of groups) {
    const file = unique(fileName(group), usedFiles, '-')
    const name = unique(identifier(group), usedExports, '_')
    exports.push({ file, name })
    // Split by size. Each part keeps the order of the schema.
    const parts: { sources: string[]; bytes: number; uses: boolean }[] = []
    for (const operation of list) {
      const state = { uses: false }
      const source = operationSource(operation, state)
      let part = parts.at(-1)
      if (!part || (part.bytes > 0 && part.bytes + source.length > maxBytes)) {
        part = { sources: [], bytes: 0, uses: false }
        parts.push(part)
      }
      part.sources.push(source)
      part.bytes += source.length
      part.uses ||= state.uses
    }
    if (parts.length === 1) {
      files.set(`${file}.ts`, moduleSource(name, parts[0]!.sources, parts[0]!.uses))
      continue
    }
    const partNames = parts.map((_, index) => `${file}.${index + 1}`)
    parts.forEach((part, index) => {
      files.set(`${partNames[index]}.ts`, moduleSource('part', part.sources, part.uses))
    })
    files.set(
      `${file}.ts`,
      `${GENERATED_HEADER}\n` +
        `import type { OperationManifest } from '@biscuit-ts/core'\n` +
        partNames
          .map((part, i) => `import { part as part${i + 1} } from './${part}${extension}'\n`)
          .join('') +
        `\nexport const ${name}: readonly OperationManifest[] = [` +
        partNames.map((_, i) => `...part${i + 1}`).join(', ') +
        `]\n`,
    )
  }

  if (shared) files.set('defs.ts', defsSource(registry))
  if (options.types) files.set('types.ts', emitTypes(operations))

  files.set(
    'index.ts',
    `${GENERATED_HEADER}\n` +
      `import type { OperationManifest } from '@biscuit-ts/core'\n` +
      exports
        .map(({ file, name }) => `import { ${name} } from './${file}${extension}'\n`)
        .join('') +
      `\nexport { ${exports.map(({ name }) => name).join(', ')} }\n` +
      (options.types ? `export type * from './types${extension}'\n` : '') +
      `\n/** Each generated operation, group after group. */\n` +
      `export const operations: readonly OperationManifest[] = [\n` +
      exports.map(({ name }) => `  ...${name},\n`).join('') +
      `]\n`,
  )
  return files
}

function defsSource(registry: DefRegistry): string {
  const names = [...registry.byName.keys()].sort()
  const all = names.map(name => `  ${JSON.stringify(name)}: ${registry.byName.get(name)!.json},\n`)
  const deps: string[] = []
  for (const name of names) {
    const direct = [...directRefs(registry.byName.get(name)!.schema, new Set(), false)].sort()
    if (direct.length > 0) deps.push(`  ${JSON.stringify(name)}: ${JSON.stringify(direct)},\n`)
  }
  return `${GENERATED_HEADER}
import type { JsonSchema } from '@biscuit-ts/core'

/** Each shared definition, once. */
const all: Readonly<Record<string, JsonSchema>> = {
${all.join('')}}

/** The definitions that each definition points at. */
const deps: Readonly<Record<string, readonly string[]>> = {
${deps.join('')}}

/**
 * Returns the \`$defs\` of a schema: each named definition, and each one that those need.
 * So each schema stands alone, and the source holds each definition once.
 */
export function defs(...roots: string[]): Record<string, JsonSchema> {
  const names = new Set(roots)
  for (const name of names) for (const dep of deps[name] ?? []) names.add(dep)
  return Object.fromEntries([...names].sort().map(name => [name, all[name]!]))
}
`
}
