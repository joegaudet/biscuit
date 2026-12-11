import type { JsonSchema } from '@biscuit-ts/core'
import is from '@sindresorhus/is'
import { isDict } from './util.js'

const PREFIX = '#/$defs/'

/** The names of the definitions that a schema points at directly. `$defs` itself is not read. */
export function directRefs(schema: unknown, out = new Set<string>(), top = true): Set<string> {
  if (is.array(schema)) {
    for (const item of schema) directRefs(item, out, false)
  } else if (isDict(schema)) {
    for (const [key, value] of Object.entries(schema)) {
      if (key === '$defs' && top) continue
      if (key === '$ref' && is.string(value) && value.startsWith(PREFIX)) {
        out.add(value.slice(PREFIX.length))
      } else if (is.object(value)) directRefs(value, out, false)
    }
  }
  return out
}

export function defsOf(schema: JsonSchema | undefined): Readonly<Record<string, JsonSchema>> {
  const defs = schema?.['$defs']
  return isDict(defs) ? (defs as Record<string, JsonSchema>) : {}
}

export function withoutDefs(schema: JsonSchema): JsonSchema {
  if (!('$defs' in schema)) return schema
  const { $defs: _defs, ...rest } = schema
  return rest
}

export interface SharedDef {
  readonly name: string
  readonly schema: JsonSchema
  readonly json: string
  /** How many schemas have it in their `$defs`. */
  uses: number
}

/**
 * Finds the definitions that the schemas of many actions share. Two definitions are one when
 * they have one name and one content. The readers share the object, so the check is fast.
 */
export class DefRegistry {
  private readonly byObject = new WeakMap<object, SharedDef | null>()
  readonly byName = new Map<string, SharedDef>()

  /** Returns the shared definition, or `undefined` when the name has other content already. */
  register(name: string, schema: JsonSchema): SharedDef | undefined {
    const cached = this.byObject.get(schema)
    if (cached !== undefined && (cached === null || cached.name === name)) {
      if (cached) cached.uses++
      return cached ?? undefined
    }
    const known = this.byName.get(name)
    let def: SharedDef | null
    if (!known) {
      def = { name, schema, json: JSON.stringify(schema), uses: 0 }
      this.byName.set(name, def)
    } else def = known.json === JSON.stringify(schema) ? known : null
    this.byObject.set(schema, def)
    if (def) def.uses++
    return def ?? undefined
  }

  /** Registers each definition of a schema. `false`: one of them clashes, keep the schema whole. */
  registerAll(schema: JsonSchema | undefined): boolean {
    let ok = true
    for (const [name, def] of Object.entries(defsOf(schema))) {
      if (!this.register(name, def)) ok = false
    }
    return ok
  }
}
