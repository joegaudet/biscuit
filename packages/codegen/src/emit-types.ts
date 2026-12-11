import type { JsonSchema, OperationManifest } from '@biscuit-ts/core'
import is from '@sindresorhus/is'
import { DefRegistry, defsOf } from './defs.js'
import { GENERATED_HEADER } from './header.js'
import { isDict, pascal, unique } from './util.js'

export interface EmitTypesOptions {
  /** Write each `description` as a doc comment. Default `true`. */
  readonly comments?: boolean
  /** The name of the interface that maps an action name to its types. Default `ActionMap`. */
  readonly mapName?: string
}

const PREFIX = '#/$defs/'
const TYPED = ['type', 'properties', '$ref', 'enum', 'const', 'anyOf', 'oneOf', 'allOf', 'items']
const SIMPLE_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/

type Names = (def: string) => string

function comment(text: unknown, pad: string, enabled: boolean): string {
  if (!enabled || !is.nonEmptyString(text)) return ''
  const lines = text.trim().replaceAll('*/', '*\\/').split(/\r?\n/)
  if (lines.length === 1) return `${pad}/** ${lines[0]} */\n`
  return `${pad}/**\n${lines.map(line => `${pad} * ${line}`.trimEnd()).join('\n')}\n${pad} */\n`
}

function literal(value: unknown): string {
  return value === null || is.string(value) || is.number(value) || is.boolean(value)
    ? JSON.stringify(value)
    : 'unknown'
}

function union(types: readonly string[], joiner = ' | '): string {
  const distinct = [...new Set(types)]
  if (joiner === ' | ' && distinct.includes('unknown')) return 'unknown'
  if (distinct.length === 1) return distinct[0]!
  return distinct.map(type => (/ [|&] |=>/.test(type) ? `(${type})` : type)).join(joiner)
}

/** `true` for a schema that is a plain object: it can be an `interface`. */
function plainObject(schema: JsonSchema): boolean {
  if (TYPED.some(key => key !== 'type' && key !== 'properties' && key in schema)) return false
  const type = schema['type']
  return type === 'object' || (type === undefined && isDict(schema['properties']))
}

class TypeWriter {
  constructor(private readonly comments: boolean) {}

  /** The members of an object type, with braces. */
  object(schema: JsonSchema, names: Names, pad: string): string {
    const properties = isDict(schema['properties']) ? schema['properties'] : {}
    const required = new Set(is.array(schema['required']) ? schema['required'] : [])
    const additional = schema['additionalProperties']
    const keys = Object.keys(properties)
    const inner = `${pad}  `
    if (keys.length === 0) {
      if (isDict(additional) && Object.keys(additional).length > 0) {
        return `{ [key: string]: ${this.type(additional, names, pad)} }`
      }
      return additional === false ? 'Record<string, never>' : '{ [key: string]: unknown }'
    }
    const lines = keys.map(key => {
      const property = properties[key] as JsonSchema | boolean
      const name = SIMPLE_KEY.test(key) ? key : JSON.stringify(key)
      const doc = isDict(property) ? comment(property['description'], inner, this.comments) : ''
      const mark = required.has(key) ? '' : '?'
      return `${doc}${inner}${name}${mark}: ${this.type(property, names, inner)}\n`
    })
    // A property type must fit the index signature, so it is `unknown`.
    if (additional !== false && additional !== undefined) {
      lines.push(`${inner}[key: string]: unknown\n`)
    }
    return `{\n${lines.join('')}${pad}}`
  }

  type(schema: JsonSchema | boolean, names: Names, pad: string): string {
    if (is.boolean(schema)) return schema ? 'unknown' : 'never'
    if (!isDict(schema)) return 'unknown'
    const ref = schema['$ref']
    if (is.string(ref)) return ref.startsWith(PREFIX) ? names(ref.slice(PREFIX.length)) : 'unknown'
    if ('const' in schema) return literal(schema['const'])
    if (is.array(schema['enum'])) return union(schema['enum'].map(literal))

    const parts: string[] = []
    const base = this.base(schema, names, pad)
    if (base !== undefined) parts.push(base)
    for (const key of ['anyOf', 'oneOf'] as const) {
      const options = schema[key]
      if (!is.array(options)) continue
      const typed = options.filter(option => is.boolean(option) || this.typed(option))
      if (typed.length === 0) continue
      parts.push(union(typed.map(option => this.type(option as JsonSchema, names, pad))))
    }
    if (is.array(schema['allOf'])) {
      for (const option of schema['allOf']) {
        if (this.typed(option)) parts.push(this.type(option as JsonSchema, names, pad))
      }
    }
    const known = parts.filter(part => part !== 'unknown')
    if (known.length === 0) return 'unknown'
    return union(known, ' & ')
  }

  private typed(schema: unknown): boolean {
    return isDict(schema) && TYPED.some(key => key in schema)
  }

  /** The type from `type`, `properties` and `items`. `undefined`: these say nothing. */
  private base(schema: JsonSchema, names: Names, pad: string): string | undefined {
    const type = schema['type']
    if (is.array(type)) {
      return union(type.map(one => this.base({ ...schema, type: one }, names, pad) ?? 'unknown'))
    }
    switch (type) {
      case 'string':
        return 'string'
      case 'integer':
      case 'number':
        return 'number'
      case 'boolean':
        return 'boolean'
      case 'null':
        return 'null'
      case 'array': {
        const items = schema['items']
        const prefix = schema['prefixItems']
        const rest =
          isDict(items) || is.boolean(items)
            ? this.type(items as JsonSchema, names, pad)
            : 'unknown'
        if (is.array(prefix)) {
          const head = prefix.map(item => this.type(item as JsonSchema, names, pad))
          return `[${[...head, `...Array<${rest}>`].join(', ')}]`
        }
        return `Array<${rest}>`
      }
      case 'object':
        return this.object(schema, names, pad)
      default:
        return isDict(schema['properties']) ? this.object(schema, names, pad) : undefined
    }
  }

  declaration(name: string, schema: JsonSchema, names: Names, doc?: unknown): string {
    const head = comment(doc ?? schema['description'], '', this.comments)
    if (plainObject(schema) && isDict(schema['properties'])) {
      const body = this.object(schema, names, '')
      if (body.startsWith('{\n')) return `${head}export interface ${name} ${body}\n`
    }
    return `${head}export type ${name} = ${this.type(schema, names, '')}\n`
  }
}

/**
 * Writes TypeScript for the manifest: an input type and an output type for each action, one
 * type for each shared definition, and an interface that maps each action name to its types.
 */
export function emitTypes(
  operations: readonly OperationManifest[],
  options: EmitTypesOptions = {},
): string {
  const writer = new TypeWriter(options.comments ?? true)
  const used = new Set<string>([options.mapName ?? 'ActionMap'])
  const out: string[] = [GENERATED_HEADER, '']

  const actions = operations.map(operation => {
    const base = pascal(operation.name)
    return {
      operation,
      input: unique(`${base}Input`, used, '_'),
      output: operation.output ? unique(`${base}Output`, used, '_') : undefined,
    }
  })

  // One type for each shared definition. A name with two contents gets two types.
  const registry = new DefRegistry()
  const typeNames = new Map<JsonSchema, string>()
  const byDefName = new Map<string, string>()
  const defSources: string[] = []
  const namesFor = (schema: JsonSchema | undefined): Names => {
    const defs = defsOf(schema)
    return def => {
      const target = defs[def]
      if (!target) return 'unknown'
      const shared = registry.register(def, target)
      const key = shared?.schema ?? target
      let name = typeNames.get(key)
      if (!name) {
        name = unique(pascal(def) || 'Def', used, '_')
        typeNames.set(key, name)
        if (shared) byDefName.set(def, name)
        // Written with the names of the schema that holds it: its `$defs` are closed.
        defSources.push(writer.declaration(name, key, namesFor(schema)))
      }
      return name
    }
  }

  const map: string[] = []
  for (const { operation, input, output } of actions) {
    out.push(writer.declaration(input, operation.input, namesFor(operation.input), ''))
    if (output && operation.output) {
      out.push(writer.declaration(output, operation.output, namesFor(operation.output), ''))
    }
    map.push(
      `  ${JSON.stringify(operation.name)}: { input: ${input}; output: ${output ?? 'unknown'} }\n`,
    )
  }
  out.push(...defSources)
  out.push(
    `/** Each action name, with the type of its input and of its output. */\n` +
      `export interface ${options.mapName ?? 'ActionMap'} {\n${map.join('')}}\n`,
  )
  return out.join('\n')
}
