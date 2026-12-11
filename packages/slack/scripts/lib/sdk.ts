// Reads the official @slack/web-api TypeScript source and turns its types into JSON Schema.
// The TypeScript type checker does the work: no type is parsed by hand.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import ts from 'typescript'

export type Schema = { [key: string]: unknown }

export interface SdkMethod {
  /** The Slack method, for example `chat.postMessage`. */
  readonly method: string
  readonly argsType: string
  readonly responseType: string
  /** `true` when the SDK lets a caller pass no argument object. */
  readonly optionalArgs: boolean
  /** `true` for a method that the SDK runs as several HTTP calls (`files.uploadV2`). */
  readonly composite: boolean
  readonly description?: string
  readonly docs?: string
  readonly deprecated: boolean
}

/**
 * A stand-in for `WebClient.ts`, which the schema folder does not hold. The response types
 * import `WebAPICallResult` from it. Written by hand from the public shape of the SDK.
 */
const WEB_CLIENT_STUB = `
export interface WebAPICallResult {
  ok: boolean;
  error?: string;
  response_metadata?: {
    warnings?: string[];
    next_cursor?: string;
    scopes?: string[];
    acceptedScopes?: string[];
    retryAfter?: number;
    messages?: string[];
  };
}
export class WebClient {}
export type WebClientEvent = string;
`

/** A type that JSON cannot hold: a function, a `Buffer`, a `Stream`. */
export class Unsupported extends Error {}

function cleanDoc(text: string): string {
  return text
    .replace(/\{@link\s+(\S+?)(?:\s+([^}]*))?\}/g, (_all, url: string, label?: string) =>
      label?.trim() ? label.trim() : url,
    )
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s+\.$/, '.')
    .trim()
}

function partsText(parts: readonly ts.SymbolDisplayPart[] | undefined): string {
  return (parts ?? []).map(part => part.text).join('')
}

export class Sdk {
  readonly program: ts.Program
  readonly checker: ts.TypeChecker
  /** Shared definitions, by name. */
  readonly defs = new Map<string, Schema>()
  private readonly defNames = new Map<ts.Symbol, string>()
  private readonly usedNames = new Set<string>()
  private readonly requestExports: Map<string, ts.Symbol>
  private readonly responseExports: Map<string, ts.Symbol>

  readonly root: string
  /** Set while a response type is read. See `structure`. */
  lenient = false

  constructor(root: string, packageDir: string) {
    this.root = root
    const require = createRequire(join(packageDir, 'package.json'))
    const slackTypes = join(
      dirname(require.resolve('@slack/types/package.json')),
      'dist/index.d.ts',
    )
    const nodeTypes = dirname(require.resolve('@types/node/package.json'))
    const stubPath = resolve(root, 'WebClient.ts')
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      paths: { '@slack/types': [slackTypes] },
    }
    const host = ts.createCompilerHost(options)
    const readFile = host.readFile.bind(host)
    const fileExists = host.fileExists.bind(host)
    const getSourceFile = host.getSourceFile.bind(host)
    host.fileExists = path => resolve(path) === stubPath || fileExists(path)
    host.readFile = path => (resolve(path) === stubPath ? WEB_CLIENT_STUB : readFile(path))
    host.getSourceFile = (path, languageVersion, ...rest) =>
      resolve(path) === stubPath
        ? ts.createSourceFile(path, WEB_CLIENT_STUB, languageVersion, true)
        : getSourceFile(path, languageVersion, ...rest)
    const roots = [
      resolve(root, 'types/request/index.ts'),
      resolve(root, 'types/response/index.ts'),
      join(nodeTypes, 'index.d.ts'),
    ]
    for (const path of roots) if (!existsSync(path)) throw new Error(`Missing ${path}`)
    this.program = ts.createProgram(roots, options, host)
    this.checker = this.program.getTypeChecker()
    this.requestExports = this.exportsOf(roots[0]!)
    this.responseExports = this.exportsOf(roots[1]!)
  }

  private exportsOf(path: string): Map<string, ts.Symbol> {
    const file = this.program.getSourceFile(path)
    const symbol = file && this.checker.getSymbolAtLocation(file)
    if (!symbol) throw new Error(`No module symbol for ${path}`)
    return new Map(this.checker.getExportsOfModule(symbol).map(item => [item.name, item]))
  }

  /** Reads the method table of `methods.ts`: each `bindApiCall<Args, Response>(this, 'name')`. */
  methods(): SdkMethod[] {
    const path = resolve(this.root, 'methods.ts')
    const source = ts.createSourceFile(
      path,
      readFileSync(path, 'utf8'),
      ts.ScriptTarget.ES2022,
      true,
    )
    const out: SdkMethod[] = []
    const visit = (node: ts.Node, trail: readonly string[]): void => {
      if (
        (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) &&
        node.initializer &&
        ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression)
      ) {
        const call = node.initializer
        const binder = (call.expression as ts.Identifier).text
        const [args, response] = call.typeArguments ?? []
        if (/^bind(ApiCall|FilesUploadV2)/.test(binder) && args && response) {
          const literal = call.arguments[1]
          const composite = binder === 'bindFilesUploadV2'
          const method =
            literal && ts.isStringLiteral(literal)
              ? literal.text
              : [...trail, node.name.getText(source)].join('.')
          const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc)
          const tags = docs.flatMap(doc => [...(doc.tags ?? [])])
          const tagText = (name: string): string | undefined => {
            const tag = tags.find(item => item.tagName.text === name)
            if (!tag) return undefined
            // `getTextOfJSDocComment` drops the URL of a link, so the raw text is read.
            const raw = tag.getText(source).replace(new RegExp(`^@${name}\\s*`), '')
            return cleanDoc(raw.replace(/^\s*\*\s?/gm, ''))
          }
          const see = tags.find(item => item.tagName.text === 'see')?.getText(source)
          const url = see && /https?:\/\/[^\s}]+/.exec(see)?.[0]
          out.push({
            method,
            argsType: args.getText(source),
            responseType: response.getText(source),
            optionalArgs: binder === 'bindApiCallWithOptionalArgument',
            composite,
            ...(tagText('description') ? { description: tagText('description')! } : {}),
            ...(url ? { docs: url } : {}),
            deprecated: tags.some(item => item.tagName.text === 'deprecated'),
          })
          return
        }
      }
      const name =
        (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) && node.name
          ? [...trail, node.name.getText(source)]
          : trail
      ts.forEachChild(node, child => visit(child, name))
    }
    visit(source, [])
    return out
  }

  /** The types of an arguments expression: one exported name, or a union of names. */
  argsTypesOf(expression: string): ts.Type[] | undefined {
    const out: ts.Type[] = []
    for (const name of expression.split('|').map(part => part.trim())) {
      const symbol = this.requestExports.get(name)
      if (!symbol) return undefined
      out.push(this.checker.getDeclaredTypeOfSymbol(this.resolveAlias(symbol)))
    }
    return out
  }

  responseTypeOf(name: string): ts.Type | undefined {
    const symbol = this.responseExports.get(name)
    return symbol && this.checker.getDeclaredTypeOfSymbol(this.resolveAlias(symbol))
  }

  private resolveAlias(symbol: ts.Symbol): ts.Symbol {
    return symbol.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol
  }

  // ───────────── The flat input object of a method ─────────────

  /** The object types that a value of the type can be: the members of each union, crossed. */
  private variants(type: ts.Type, depth = 0): ts.Type[] {
    if (type.isUnion()) {
      return type.types
        .filter(member => !(member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)))
        .flatMap(member => this.variants(member, depth + 1))
    }
    return [type]
  }

  /**
   * One flat object schema for an arguments type. A union of argument shapes becomes one
   * object: a key is required only when each shape requires it, and a key has each type that
   * a shape gives it. Rules between keys ("pass `text` or `blocks`") are lost on purpose: a
   * model reads a flat object better than a union of 24 shapes, and Slack checks the rest.
   */
  flatObject(
    types: readonly ts.Type[],
    omit: ReadonlySet<string>,
  ): { schema: Schema; dropped: { key: string; required: boolean; reason: string }[] } {
    const variants = types.flatMap(type => this.variants(type))
    if (variants.length === 0) throw new Unsupported('no object shape')
    const droppedIn = new Map<string, { count: number; reason: string }>()
    interface Slot {
      schemas: Schema[]
      seen: Set<string>
      requiredIn: number
      description?: string
      deprecated?: boolean
    }
    const slots = new Map<string, Slot>()
    for (const variant of variants) {
      // `object`: an argument object with no known key.
      if (variant.flags & ts.TypeFlags.NonPrimitive) continue
      if (!(variant.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) {
        throw new Unsupported(`arguments are not an object: ${this.checker.typeToString(variant)}`)
      }
      for (const prop of this.checker.getPropertiesOfType(variant)) {
        if (omit.has(prop.name)) continue
        const propType = this.checker.getTypeOfSymbol(prop)
        let schema: Schema | undefined
        try {
          schema = this.propertySchema(propType)
        } catch (error) {
          if (!(error instanceof Unsupported)) throw error
          // A key that JSON cannot hold (a `Buffer`): the action cannot send it.
          const entry = droppedIn.get(prop.name) ?? { count: 0, reason: error.message }
          if (!(prop.flags & ts.SymbolFlags.Optional)) entry.count += 1
          droppedIn.set(prop.name, entry)
          continue
        }
        if (!schema) continue
        const slot = slots.get(prop.name) ?? { schemas: [], seen: new Set(), requiredIn: 0 }
        slots.set(prop.name, slot)
        const key = JSON.stringify(schema)
        if (!slot.seen.has(key)) {
          slot.seen.add(key)
          slot.schemas.push(schema)
        }
        if (!(prop.flags & ts.SymbolFlags.Optional)) slot.requiredIn += 1
        const doc = this.docOf(prop)
        slot.description ??= doc.description
        slot.deprecated ??= doc.deprecated
      }
    }
    const properties: Record<string, Schema> = {}
    const required: string[] = []
    for (const [name, slot] of [...slots].sort(([a], [b]) => a.localeCompare(b))) {
      const merged = this.union(slot.schemas)
      properties[name] = {
        ...merged,
        ...(slot.description ? { description: slot.description } : {}),
        ...(slot.deprecated ? { deprecated: true } : {}),
      }
      if (slot.requiredIn === variants.length) required.push(name)
    }
    const dropped = [...droppedIn].map(([key, entry]) => ({
      key,
      required: entry.count === variants.length,
      reason: entry.reason,
    }))
    for (const { key } of dropped) delete properties[key]
    return {
      schema: { type: 'object', properties, ...(required.length > 0 ? { required } : {}) },
      dropped,
    }
  }

  // ───────────── Types to JSON Schema ─────────────

  private docOf(symbol: ts.Symbol): { description?: string; deprecated?: boolean } {
    const tags = symbol.getJsDocTags(this.checker)
    const tagged = tags.find(tag => tag.name === 'description')
    const text = cleanDoc(
      tagged ? partsText(tagged.text) : partsText(symbol.getDocumentationComment(this.checker)),
    )
    const deprecated = tags.some(tag => tag.name === 'deprecated')
    return { ...(text ? { description: text } : {}), ...(deprecated ? { deprecated } : {}) }
  }

  /** The schema of a property type. `undefined` for `never` and `undefined`: no such key. */
  private propertySchema(type: ts.Type): Schema | undefined {
    if (type.flags & (ts.TypeFlags.Never | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) {
      return undefined
    }
    return this.schema(type, 0)
  }

  private union(schemas: readonly Schema[]): Schema {
    const unique = new Map<string, Schema>()
    for (const schema of schemas) unique.set(JSON.stringify(schema), schema)
    const list = [...unique.values()]
    // `{}` accepts each value, so a union with it is `{}`.
    if (list.some(schema => Object.keys(schema).length === 0)) return {}
    const constants = list.filter(schema => 'const' in schema)
    const rest = list.filter(schema => !('const' in schema))
    const merged: Schema[] = [...rest]
    if (constants.length > 0) {
      const values = constants.map(schema => schema['const'])
      const kinds = new Set(values.map(value => typeof value))
      const covered = rest.some(schema => kinds.size === 1 && schema['type'] === [...kinds][0])
      if (!covered) {
        const type = kinds.size === 1 ? { type: [...kinds][0] } : {}
        if (values.length === 2 && values.includes(true) && values.includes(false)) {
          merged.push({ type: 'boolean' })
        } else
          merged.push(
            values.length === 1 ? { ...type, const: values[0] } : { ...type, enum: values },
          )
      }
    }
    if (merged.length === 1) return merged[0]!
    return { anyOf: merged }
  }

  private defName(symbol: ts.Symbol): string {
    const known = this.defNames.get(symbol)
    if (known) return known
    const file = symbol.declarations?.[0]?.getSourceFile().fileName ?? ''
    const response = /types\/response\/(\w+)\.ts$/.exec(file)?.[1]
    const base = (
      response && response !== symbol.name ? response + symbol.name : symbol.name
    ).replace(/[^A-Za-z0-9_]/g, '')
    let name = base || 'Type'
    for (let index = 2; this.usedNames.has(name); index++) name = `${base}${index}`
    this.usedNames.add(name)
    this.defNames.set(symbol, name)
    return name
  }

  /** The symbol that names a type, when it is worth a shared definition. */
  private named(type: ts.Type): ts.Symbol | undefined {
    if (type.aliasSymbol) return type.aliasTypeArguments?.length ? undefined : type.aliasSymbol
    const symbol = type.getSymbol()
    if (!symbol || !(type.flags & ts.TypeFlags.Object)) return undefined
    if (!(symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class))) return undefined
    const reference = type as ts.TypeReference
    if (reference.typeArguments?.length) return undefined
    return symbol
  }

  private external(symbol: ts.Symbol | undefined): boolean {
    const file = symbol?.declarations?.[0]?.getSourceFile()
    // A mapped type (`Partial`, `Record`) has an anonymous symbol in the library. It is plain data.
    if (!file || !symbol || !(symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class))) {
      return false
    }
    return (
      this.program.isSourceFileDefaultLibrary(file) ||
      /node_modules\/@types\/node\//.test(file.fileName)
    )
  }

  schema(type: ts.Type, depth: number): Schema {
    const { checker } = this
    const flags = type.flags
    if (depth > 40) return {}
    if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return {}
    if (flags & ts.TypeFlags.Never) throw new Unsupported('never')
    if (flags & ts.TypeFlags.Null) return { type: 'null' }
    if (flags & ts.TypeFlags.BooleanLiteral) {
      return { const: (type as ts.Type & { intrinsicName: string }).intrinsicName === 'true' }
    }
    if (type.isStringLiteral() || type.isNumberLiteral()) return { const: type.value }
    if (flags & ts.TypeFlags.Boolean) return { type: 'boolean' }
    if (flags & (ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping)) {
      return { type: 'string' }
    }
    if (flags & ts.TypeFlags.Number) return { type: 'number' }
    if (flags & (ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral)) return { type: 'integer' }
    if (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) throw new Unsupported('undefined')
    if (flags & (ts.TypeFlags.ESSymbol | ts.TypeFlags.UniqueESSymbol)) {
      throw new Unsupported('symbol')
    }
    if (flags & ts.TypeFlags.TypeParameter) return {}

    const symbol = this.named(type)
    if (symbol && !this.external(symbol) && !checker.isArrayType(type)) {
      const known = this.defNames.get(symbol)
      if (known) return { $ref: `#/components/schemas/${known}` }
      const name = this.defName(symbol)
      const doc = this.docOf(symbol)
      try {
        const body = this.structure(type, depth + 1)
        this.defs.set(name, { ...body, ...(doc.description && !body['description'] ? doc : {}) })
      } catch (error) {
        this.defNames.delete(symbol)
        this.usedNames.delete(name)
        throw error
      }
      return { $ref: `#/components/schemas/${name}` }
    }
    return this.structure(type, depth + 1)
  }

  private structure(type: ts.Type, depth: number): Schema {
    const { checker } = this
    if (type.isUnion()) {
      const members = type.types.filter(
        member => !(member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)),
      )
      return this.union(members.map(member => this.schema(member, depth)))
    }
    if (checker.isTupleType(type)) {
      const reference = type as ts.TupleTypeReference
      const elements = checker.getTypeArguments(reference)
      const flagsOf = reference.target.elementFlags
      const min = flagsOf.filter(flag => flag & ts.ElementFlags.Required).length
      const open = flagsOf.some(flag => flag & ts.ElementFlags.Variable)
      return {
        type: 'array',
        items: this.union(elements.map(element => this.schema(element, depth))),
        ...(min > 0 ? { minItems: min } : {}),
        ...(open ? {} : { maxItems: elements.length }),
      }
    }
    if (checker.isArrayType(type)) {
      const [element] = checker.getTypeArguments(type as ts.TypeReference)
      return { type: 'array', items: element ? this.schema(element, depth) : {} }
    }
    if (type.isIntersection()) {
      // `string & {}` and friends: a primitive with a brand.
      const primitive = type.types.find(
        member => member.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike),
      )
      if (primitive) return this.schema(primitive, depth)
    }
    if (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
      const symbol = type.getSymbol() ?? type.aliasSymbol
      if (this.external(symbol)) {
        throw new Unsupported(`${symbol?.name ?? 'a library type'} is not JSON`)
      }
      if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) {
        throw new Unsupported('a function is not JSON')
      }
      const properties: Record<string, Schema> = {}
      const required: string[] = []
      for (const prop of checker.getPropertiesOfType(type)) {
        let schema: Schema | undefined
        try {
          schema = this.propertySchema(checker.getTypeOfSymbol(prop))
        } catch (error) {
          // In a response, a key with a type that JSON cannot hold accepts any value.
          if (!this.lenient || !(error instanceof Unsupported)) throw error
          schema = {}
        }
        if (!schema) continue
        properties[prop.name] = { ...schema, ...this.docOf(prop) }
        if (!(prop.flags & ts.SymbolFlags.Optional)) required.push(prop.name)
      }
      const index = checker.getIndexInfosOfType(type)[0]
      return {
        type: 'object',
        ...(Object.keys(properties).length > 0 ? { properties } : {}),
        ...(required.length > 0 ? { required } : {}),
        ...(index ? { additionalProperties: this.schema(index.type, depth) } : {}),
      }
    }
    if (type.flags & ts.TypeFlags.NonPrimitive) return { type: 'object' }
    if (type.flags & ts.TypeFlags.Index) return { type: 'string' }
    if (
      type.flags &
      (ts.TypeFlags.Conditional | ts.TypeFlags.IndexedAccess | ts.TypeFlags.Substitution)
    ) {
      return {}
    }
    throw new Unsupported(`no rule for ${checker.typeToString(type)}`)
  }

  /** The definitions that a schema uses, and the ones those use. */
  closure(schemas: readonly unknown[]): Record<string, Schema> {
    const out = new Map<string, Schema>()
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) return void value.forEach(walk)
      if (value === null || typeof value !== 'object') return
      for (const [key, item] of Object.entries(value)) {
        if (key === '$ref' && typeof item === 'string') {
          const name = item.slice('#/components/schemas/'.length)
          const def = this.defs.get(name)
          if (def && !out.has(name)) {
            out.set(name, def)
            walk(def)
          }
        } else walk(item)
      }
    }
    walk(schemas)
    return Object.fromEntries([...out].sort(([a], [b]) => a.localeCompare(b)))
  }
}
