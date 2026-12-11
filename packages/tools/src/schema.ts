import type { JsonSchema } from '@biscuit-ts/core'
import is from '@sindresorhus/is'

/** A JSON Schema whose root is an object. Model APIs need this for a tool input. */
export type ObjectSchema = JsonSchema & { readonly type: 'object' }

/** Returns the schema with `type: 'object'` at the root. */
export function objectSchema(schema: JsonSchema): ObjectSchema {
  if (schema['type'] === 'object') return schema as ObjectSchema
  return { ...schema, type: 'object' }
}

const KEPT = ['type', 'enum', 'const', 'format', 'default', 'minimum', 'maximum', 'nullable']
const MAX_DESCRIPTION = 120
const MAX_ENUM = 20

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function resolve(schema: JsonSchema, root: JsonSchema): JsonSchema {
  const ref = schema['$ref']
  if (!is.string(ref) || !ref.startsWith('#/')) return schema
  let target: unknown = root
  for (const part of ref.slice(2).split('/')) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
    target = is.plainObject(target) ? target[key] : undefined
  }
  return is.plainObject(target) ? (target as JsonSchema) : {}
}

function compact(schema: unknown, root: JsonSchema, depth: number): JsonSchema {
  if (!is.plainObject(schema)) return {}
  const source = resolve(schema as JsonSchema, root)
  const out: Record<string, unknown> = {}
  for (const key of KEPT) if (source[key] !== undefined) out[key] = source[key]
  if (is.array(out['enum']) && out['enum'].length > MAX_ENUM) {
    out['enum'] = [...out['enum'].slice(0, MAX_ENUM), '…']
  }
  if (is.string(source['description'])) {
    out['description'] = clip(source['description'].trim(), MAX_DESCRIPTION)
  }
  if (depth <= 0) return out
  if (is.plainObject(source['properties'])) {
    out['properties'] = Object.fromEntries(
      Object.entries(source['properties']).map(([key, value]) => [
        key,
        compact(value, root, depth - 1),
      ]),
    )
  }
  if (is.array(source['required'])) out['required'] = source['required']
  if (source['additionalProperties'] === false) out['additionalProperties'] = false
  if (is.plainObject(source['items'])) out['items'] = compact(source['items'], root, depth - 1)
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    const list = source[key]
    if (is.array(list)) out[key] = list.map(item => compact(item, root, depth - 1))
  }
  return out
}

/**
 * A short form of an input schema, for a search result. It keeps the types, the required
 * keys and the enums. It resolves local `$ref` values, cuts long descriptions and stops at
 * `depth` levels (default 3).
 */
export function compactSchema(schema: JsonSchema, depth = 3): JsonSchema {
  return compact(schema, schema, depth)
}
