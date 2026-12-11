// Reads the official Notion SDK (`@notionhq/client`, TypeScript) and writes an OpenAPI 3.1
// document for `@biscuit-ts/codegen`. Notion publishes no complete OpenAPI file, so the SDK's
// generated endpoint modules are the best machine-readable source.
//
//   node scripts/extract.ts            writes schema/.generated/notion-sdk.openapi.json and the report
//   node scripts/extract.ts --check    writes nothing; fails when the files on disk are stale
//
// The SDK folder is `$BISCUIT_SCHEMAS/notion/notion-sdk-js` (default /home/user/biscuit-schemas).
//
// What comes from where:
// - method, path and the place of each key (path, query, body, form data): the endpoint const.
// - the schema of each key: the exported `<Endpoint>Parameters` type, through the type checker
//   (`ts-json-schema-generator`). Named SDK types become shared `components.schemas` entries.
// - the output schema: the exported `<Endpoint>Response` type.
// - the summary: the JSDoc comment of the endpoint const.
//
// A request type that is a union of objects is flattened to one object, because a Biscuit
// action input is one flat object. Each key takes the union of its schemas over the variants.
// A key is required when each variant requires it. An `anyOf` of `required` lists keeps the
// keys that each variant needs. The flat schema accepts a mix of keys of two variants, which
// the TypeScript union does not. The report counts these endpoints.
//
// An endpoint whose type cannot be converted gets a permissive schema (each key accepts any
// value) and an entry in the report. Nothing is invented.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGenerator, type SchemaGenerator } from 'ts-json-schema-generator'
import ts from 'typescript'

type Dict = Record<string, unknown>

interface Endpoint {
  /** The name of the const in the SDK, for example `createPage`. */
  readonly name: string
  /** The SDK module, for example `pages`. */
  readonly module: string
  readonly method: string
  /** For example `/pages/{page_id}`. */
  readonly path: string
  readonly pathParams: readonly string[]
  readonly queryParams: readonly string[]
  readonly bodyParams: readonly string[]
  readonly formDataParams: readonly string[]
  readonly headers: Readonly<Record<string, string>>
  readonly summary?: string
}

interface ReportEntry {
  readonly endpoint: string
  readonly module: string
  readonly operation: string
  readonly operationId?: string
  /** `extracted`: from the SDK type. `permissive`: the type could not be converted. */
  readonly input: 'extracted' | 'permissive'
  readonly output: 'extracted' | 'none'
  /** The number of object variants of the request type that were flattened. */
  readonly variants: number
  readonly notes: readonly string[]
}

const here = dirname(fileURLToPath(import.meta.url))
const packageRoot = resolve(here, '..')
const schemasRoot = process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas'
const sdkRoot = join(schemasRoot, 'notion', 'notion-sdk-js')
const outFile = join(packageRoot, 'schema', '.generated', 'notion-sdk.openapi.json')
const reportFile = join(packageRoot, 'schema', '.generated', 'extraction-report.json')

// ───────────────────────────── 1. A copy of the SDK with JSDoc comments ─────────────────────────────

// The SDK documents most properties with `//` comments. The schema generator reads JSDoc only.
// So the copy turns the `//` lines in front of a property or a type alias into one JSDoc block.
function withJsDoc(fileName: string, text: string): string {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true)
  const edits: { pos: number; end: number; text: string }[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isPropertySignature(node) || ts.isTypeAliasDeclaration(node)) {
      const ranges = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []
      const lines = ranges.filter(range => range.kind === ts.SyntaxKind.SingleLineCommentTrivia)
      const hasBlock = ranges.some(range => range.kind === ts.SyntaxKind.MultiLineCommentTrivia)
      const first = lines[0]
      const last = lines.at(-1)
      if (first && last && !hasBlock) {
        const body = lines
          .map(range => text.slice(range.pos + 2, range.end).trim())
          .filter(line => !/^(cspell|eslint|prettier)[:-]/.test(line))
          .join(' ')
          .replaceAll('*/', '*\\/')
          // A leading `@` would start a JSDoc tag.
          .replace(/^@/, '\\@')
        if (body !== '') edits.push({ pos: first.pos, end: last.end, text: `/** ${body} */` })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  let out = text
  for (const edit of edits.sort((a, b) => b.pos - a.pos)) {
    out = out.slice(0, edit.pos) + edit.text + out.slice(edit.end)
  }
  return out
}

function copySdk(target: string): string[] {
  const from = join(sdkRoot, 'api-endpoints')
  const names = readdirSync(from)
    .filter(name => name.endsWith('.ts'))
    .sort()
  mkdirSync(join(target, 'api-endpoints'), { recursive: true })
  for (const name of names) {
    const text = readFileSync(join(from, name), 'utf8')
    writeFileSync(join(target, 'api-endpoints', name), withJsDoc(name, text))
  }
  writeFileSync(
    join(target, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        lib: ['ES2022', 'DOM'],
        types: [],
      },
      include: ['api-endpoints/*.ts'],
    }),
  )
  return names
}

// ───────────────────────────── 2. The endpoint consts ─────────────────────────────

function stringList(node: ts.Expression | undefined): string[] {
  if (!node || !ts.isArrayLiteralExpression(node)) return []
  return node.elements.filter(ts.isStringLiteralLike).map(element => element.text)
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  for (const member of object.properties) {
    if (ts.isPropertyAssignment(member) && member.name.getText() === name) {
      return member.initializer
    }
  }
  return undefined
}

/** `(p) => \`pages/${p.page_id}/move\`` gives `/pages/{page_id}/move`. */
function pathTemplate(node: ts.Expression | undefined, endpoint: string): string {
  if (!node || !ts.isArrowFunction(node)) throw new Error(`${endpoint}: no path function`)
  const body = node.body
  if (ts.isNoSubstitutionTemplateLiteral(body) || ts.isStringLiteral(body)) return `/${body.text}`
  if (!ts.isTemplateExpression(body)) throw new Error(`${endpoint}: the path is not a template`)
  let path = body.head.text
  for (const span of body.templateSpans) {
    const expression = span.expression
    if (!ts.isPropertyAccessExpression(expression)) {
      throw new Error(`${endpoint}: a path part is not a parameter`)
    }
    path += `{${expression.name.text}}${span.literal.text}`
  }
  return `/${path}`
}

function summaryOf(statement: ts.VariableStatement): string | undefined {
  const docs = ts.getJSDocCommentsAndTags(statement).filter(ts.isJSDoc)
  const comment = docs.at(-1)?.comment
  const text = comment === undefined ? undefined : ts.getTextOfJSDocComment(comment)
  return text?.replaceAll(/\s+/g, ' ').trim().replace(/\.$/, '') || undefined
}

function readEndpoints(folder: string, files: readonly string[]): Endpoint[] {
  const endpoints: Endpoint[] = []
  for (const file of files) {
    const text = readFileSync(join(folder, 'api-endpoints', file), 'utf8')
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true)
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const declaration of statement.declarationList.declarations) {
        let value = declaration.initializer
        if (value && ts.isAsExpression(value)) value = value.expression
        if (!value || !ts.isObjectLiteralExpression(value)) continue
        const method = property(value, 'method')
        if (!method || !ts.isStringLiteral(method) || !property(value, 'path')) continue
        const name = declaration.name.getText()
        const headers: Record<string, string> = {}
        const rawHeaders = property(value, 'headers')
        if (rawHeaders && ts.isObjectLiteralExpression(rawHeaders)) {
          for (const member of rawHeaders.properties) {
            if (ts.isPropertyAssignment(member) && ts.isStringLiteral(member.initializer)) {
              headers[member.name.getText().replaceAll(/["']/g, '')] = member.initializer.text
            }
          }
        }
        const summary = summaryOf(statement)
        endpoints.push({
          name,
          module: file.replace(/\.ts$/, ''),
          method: method.text.toUpperCase(),
          path: pathTemplate(property(value, 'path'), name),
          pathParams: stringList(property(value, 'pathParams')),
          queryParams: stringList(property(value, 'queryParams')),
          bodyParams: stringList(property(value, 'bodyParams')),
          formDataParams: stringList(property(value, 'formDataParams')),
          headers,
          ...(summary ? { summary } : {}),
        })
      }
    }
  }
  return endpoints
}

// ───────────────────────────── 3. Names ─────────────────────────────

const camel = (text: string): string =>
  text.replaceAll(/[-_ ]+(\w)/g, (_, letter: string) => letter.toUpperCase())
const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)

/**
 * `createPage` in `pages` gives `create`. `getPageProperty` gives `getProperty`. The noun of
 * the group goes away when it comes right after the verb, or when it starts the name. A name
 * that would be empty, or that another endpoint of the group has, keeps the SDK name.
 */
function shortVerb(endpoint: Endpoint, group: string): string {
  const plural = upperFirst(group)
  const singular = plural.replace(/s$/, '')
  const { name } = endpoint
  const head = /^[a-z]+/.exec(name)?.[0] ?? ''
  const rest = name.slice(head.length)
  for (const noun of [plural, singular]) {
    if (rest.startsWith(noun) && !/^[a-z]/.test(rest.slice(noun.length))) {
      return head + rest.slice(noun.length)
    }
    if (upperFirst(name).startsWith(noun) && name.length > noun.length) {
      const tail = name.slice(noun.length)
      if (!/^[a-z]/.test(tail)) return lowerFirst(tail)
    }
  }
  return name
}

function operationIds(endpoints: readonly Endpoint[]): Map<Endpoint, string> {
  const ids = new Map<Endpoint, string>()
  const byGroup = new Map<string, Endpoint[]>()
  for (const endpoint of endpoints) {
    const group = camel(endpoint.module)
    byGroup.set(group, [...(byGroup.get(group) ?? []), endpoint])
  }
  for (const [group, list] of byGroup) {
    const short = list.map(endpoint => shortVerb(endpoint, group))
    list.forEach((endpoint, index) => {
      const verb = short[index]!
      const clash = short.filter(other => other === verb).length > 1
      ids.set(endpoint, `${group}/${clash ? endpoint.name : verb}`)
    })
  }
  return ids
}

// ───────────────────────────── 4. Schemas ─────────────────────────────

const REF = '#/definitions/'

class Schemas {
  readonly definitions: Record<string, Dict> = {}
  private readonly generator: SchemaGenerator

  constructor(generator: SchemaGenerator) {
    this.generator = generator
  }

  /** The schema of an exported type. Its definitions go into `this.definitions`. */
  schema(typeName: string): Dict {
    const result = this.generator.createSchema(typeName) as Dict
    const { definitions, $schema: _schema, ...root } = result
    for (const [name, definition] of Object.entries((definitions ?? {}) as Record<string, Dict>)) {
      const known = this.definitions[name]
      if (known && JSON.stringify(known) !== JSON.stringify(definition)) {
        throw new Error(`Two different definitions of ${name}`)
      }
      this.definitions[name] = definition
    }
    return root
  }

  deref(schema: Dict): Dict {
    let current = schema
    for (let depth = 0; depth < 20; depth++) {
      const ref = current['$ref']
      if (typeof ref !== 'string') return current
      const target = this.definitions[decodeURIComponent(ref.slice(REF.length))]
      if (!target) throw new Error(`Unknown reference ${ref}`)
      current = target
    }
    throw new Error('A reference loop')
  }

  /** The object variants of a request type. Throws when the type is not a union of objects. */
  variants(schema: Dict): Dict[] {
    const value = this.deref(schema)
    const union = value['anyOf'] ?? value['oneOf']
    if (Array.isArray(union)) return union.flatMap(option => this.variants(option as Dict))
    if (Array.isArray(value['allOf'])) {
      let merged: Dict[] = [{ type: 'object', properties: {}, required: [] }]
      for (const part of value['allOf'] as Dict[]) {
        const options = this.variants(part)
        merged = merged.flatMap(left =>
          options.map(right => ({
            type: 'object',
            properties: { ...(left['properties'] as Dict), ...(right['properties'] as Dict) },
            required: [
              ...(left['required'] as string[]),
              ...((right['required'] ?? []) as string[]),
            ],
          })),
        )
      }
      return merged
    }
    if (value['type'] !== 'object') {
      throw new Error(
        `a request type that is not an object (${JSON.stringify(value).slice(0, 80)})`,
      )
    }
    return [value]
  }
}

interface Flat {
  readonly properties: Record<string, Dict>
  readonly required: readonly string[]
  /** The `required` list of each variant, when the lists differ. */
  readonly requiredSets: readonly (readonly string[])[]
  readonly variants: number
  /** `true` when a variant accepts keys that it does not name. */
  readonly open: boolean
}

function flatten(variants: readonly Dict[]): Flat {
  const properties: Record<string, Dict> = {}
  const seen: Record<string, Set<string>> = {}
  const options: Record<string, Dict[]> = {}
  let open = false
  for (const variant of variants) {
    const additional = variant['additionalProperties']
    // `Record<string, never>` gives `{ not: {} }`: no extra key is valid.
    const never = isDict(additional) && isDict(additional['not'])
    if (additional !== false && additional !== undefined && !never) open = true
    for (const [key, schema] of Object.entries(
      (variant['properties'] ?? {}) as Record<string, Dict>,
    )) {
      const text = JSON.stringify(schema)
      seen[key] ??= new Set()
      if (seen[key].has(text)) continue
      seen[key].add(text)
      ;(options[key] ??= []).push(schema)
    }
  }
  for (const [key, list] of Object.entries(options)) {
    properties[key] = list.length === 1 ? list[0]! : mergeOptions(list)
  }
  const lists = variants.map(variant =>
    ((variant['required'] ?? []) as string[]).filter(key => key in properties).sort(),
  )
  const required = Object.keys(properties).filter(key => lists.every(list => list.includes(key)))
  const distinct = [...new Set(lists.map(list => JSON.stringify(list)))].map(
    text => JSON.parse(text) as string[],
  )
  return {
    properties,
    required,
    requiredSets: distinct.length > 1 ? distinct : [],
    variants: variants.length,
    open,
  }
}

/** The union of the schemas of one key. Constants of one type join into one `enum`. */
function mergeOptions(list: readonly Dict[]): Dict {
  const description = list.map(schema => schema['description']).find(isString)
  const bare = list.map(({ description: _description, ...rest }) => rest)
  const constants = bare.every(
    schema =>
      Object.keys(schema).every(key => key === 'type' || key === 'const') && 'const' in schema,
  )
  if (constants) {
    const types = [...new Set(bare.map(schema => schema['type']))]
    return {
      ...(types.length === 1 && types[0] !== undefined ? { type: types[0] } : {}),
      enum: [...new Set(bare.map(schema => schema['const']))],
      ...(description ? { description } : {}),
    }
  }
  const unique = [...new Map(bare.map(schema => [JSON.stringify(schema), schema])).values()]
  if (unique.length === 1) return { ...unique[0], ...(description ? { description } : {}) }
  return { anyOf: unique, ...(description ? { description } : {}) }
}

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function isString(value: unknown): value is string {
  return typeof value === 'string'
}

// ───────────────────────────── 5. The OpenAPI document ─────────────────────────────

const ANY_VALUE = 'Any JSON value. The SDK type of this endpoint could not be converted.'

function build(folder: string, files: readonly string[]): { document: Dict; report: Dict } {
  // An endpoint with fixed headers (a streaming variant) comes after the plain one.
  const endpoints = readEndpoints(folder, files).sort(
    (a, b) => Object.keys(a.headers).length - Object.keys(b.headers).length,
  )
  const ids = operationIds(endpoints)
  const generator = createGenerator({
    path: join(folder, 'api-endpoints', '*.ts'),
    tsconfig: join(folder, 'tsconfig.json'),
    expose: 'export',
    jsDoc: 'extended',
    topRef: false,
    additionalProperties: false,
    skipTypeCheck: true,
    sortProps: true,
    strictTuples: false,
    encodeRefs: true,
    discriminatorType: 'json-schema',
    functions: 'hide',
  })
  const schemas = new Schemas(generator)
  const paths: Record<string, Dict> = {}
  const entries: ReportEntry[] = []
  const variantsOfOne: Dict[] = []

  for (const endpoint of endpoints) {
    const operation = `${endpoint.method} ${endpoint.path}`
    const notes: string[] = []
    const typeBase = upperFirst(endpoint.name)
    const places = new Map<string, 'path' | 'query' | 'body' | 'form'>()
    for (const key of endpoint.bodyParams) places.set(key, 'body')
    for (const key of endpoint.formDataParams) places.set(key, 'form')
    for (const key of endpoint.queryParams) places.set(key, 'query')
    for (const key of endpoint.pathParams) places.set(key, 'path')

    const methodKey = endpoint.method.toLowerCase()
    if (isDict(paths[endpoint.path]?.[methodKey])) {
      // Two SDK endpoints with one method and path: the second is a variant of the first
      // (a streaming response). An OpenAPI document holds one operation for each method and path.
      variantsOfOne.push({
        endpoint: endpoint.name,
        module: endpoint.module,
        operation,
        headers: endpoint.headers,
        note: 'The same method and path as another endpoint. Not a separate operation.',
      })
      continue
    }

    let flat: Flat | undefined
    let input: ReportEntry['input'] = 'extracted'
    try {
      flat = flatten(schemas.variants(schemas.schema(`${typeBase}Parameters`)))
    } catch (error) {
      input = 'permissive'
      notes.push(`input: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (flat) {
      // The SDK lists no body key for a body that is one named type (the views endpoints).
      // `Client.ts` sends each other key of the arguments as the body there. So does this.
      const wholeBody = endpoint.bodyParams.length === 0 && endpoint.formDataParams.length === 0
      const extra = Object.keys(flat.properties).filter(key => !places.has(key))
      if (extra.length > 0 && wholeBody && endpoint.method !== 'GET') {
        for (const key of extra) places.set(key, 'body')
        notes.push(`the SDK lists no body keys: ${extra.length} keys of the type go in the body`)
      } else {
        // The SDK does not send a key that is in no list. This schema leaves it out too.
        for (const key of extra)
          notes.push(`dropped "${key}": in the type and in no parameter list`)
      }
      for (const key of places.keys()) {
        if (!(key in flat.properties))
          notes.push(`the key "${key}" is in a list and not in the type`)
      }
      if (flat.variants > 1) notes.push(`flattened ${flat.variants} variants of the request type`)
    }
    const schemaOf = (key: string): Dict => flat?.properties[key] ?? { description: ANY_VALUE }
    const requiredKey = (key: string): boolean => flat?.required.includes(key) ?? false

    const parameters: Dict[] = []
    for (const [key, place] of places) {
      if (place !== 'path' && place !== 'query') continue
      if (flat && !(key in flat.properties)) continue
      parameters.push({
        name: key,
        in: place,
        required: place === 'path' ? true : requiredKey(key),
        schema: place === 'path' && !flat ? { type: 'string' } : schemaOf(key),
      })
    }
    const bodyKeys = [...places]
      .filter(
        ([key, place]) =>
          (place === 'body' || place === 'form') && (!flat || key in flat.properties),
      )
      .map(([key]) => key)
    let requestBody: Dict | undefined
    if (bodyKeys.length > 0) {
      const bodySchema: Dict = {
        type: 'object',
        properties: Object.fromEntries(bodyKeys.map(key => [key, schemaOf(key)])),
        additionalProperties: flat ? flat.open : true,
      }
      const required = bodyKeys.filter(requiredKey)
      if (required.length > 0) bodySchema['required'] = required
      const sets = (flat?.requiredSets ?? [])
        .map(set => set.filter(key => bodyKeys.includes(key) && !required.includes(key)))
        .map(set => JSON.stringify(set))
      const distinct = [...new Set(sets)].map(text => JSON.parse(text) as string[])
      // An empty list means one variant needs no extra key: then there is no rule to keep.
      if (distinct.length > 1 && distinct.every(set => set.length > 0)) {
        bodySchema['anyOf'] = distinct.map(set => ({ required: set }))
      }
      const media = endpoint.formDataParams.length > 0 ? 'multipart/form-data' : 'application/json'
      requestBody = { required: true, content: { [media]: { schema: bodySchema } } }
    }

    let output: ReportEntry['output'] = 'extracted'
    let response: Dict | undefined
    try {
      response = schemas.schema(`${typeBase}Response`)
    } catch (error) {
      output = 'none'
      notes.push(`output: ${error instanceof Error ? error.message : String(error)}`)
    }

    const operationId = ids.get(endpoint)!
    const item = (paths[endpoint.path] ??= {})
    item[methodKey] = {
      operationId,
      tags: [camel(endpoint.module)],
      ...(endpoint.summary ? { summary: endpoint.summary } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(requestBody ? { requestBody } : {}),
      responses: {
        '200': {
          description: 'OK',
          ...(response ? { content: { 'application/json': { schema: response } } } : {}),
        },
      },
      'x-notion-sdk': {
        endpoint: endpoint.name,
        module: endpoint.module,
        ...(endpoint.formDataParams.length > 0 ? { formDataParams: endpoint.formDataParams } : {}),
        ...(Object.keys(endpoint.headers).length > 0 ? { headers: endpoint.headers } : {}),
      },
    }
    entries.push({
      endpoint: endpoint.name,
      module: endpoint.module,
      operation,
      operationId,
      input,
      output,
      variants: flat?.variants ?? 0,
      notes,
    })
  }

  // Definition names go into `$ref` paths and TypeScript names: keep them plain.
  const rename = new Map<string, string>()
  const taken = new Set<string>()
  for (const name of Object.keys(schemas.definitions).sort()) {
    let plain = name.replaceAll(/[^A-Za-z0-9_]+/g, '_').replaceAll(/^_+|_+$/g, '') || 'Type'
    while (taken.has(plain)) plain += '_'
    taken.add(plain)
    rename.set(name, plain)
  }
  const fix = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(fix)
    if (!isDict(value)) return value
    const out: Dict = {}
    for (const [key, inner] of Object.entries(value)) {
      if (key === '$ref' && isString(inner) && inner.startsWith(REF)) {
        const name = decodeURIComponent(inner.slice(REF.length))
        out[key] = `#/components/schemas/${rename.get(name) ?? name}`
      } else out[key] = fix(inner)
    }
    return out
  }
  const components: Dict = {}
  for (const [name, plain] of [...rename].sort((a, b) => a[1].localeCompare(b[1]))) {
    components[plain] = fix(schemas.definitions[name])
  }

  const clientText = readFileSync(join(sdkRoot, 'Client.ts'), 'utf8')
  const version = /static readonly defaultNotionVersion = "([^"]+)"/.exec(clientText)?.[1]
  if (!version) throw new Error('Client.ts: no defaultNotionVersion')
  const baseUrl = /DEFAULT_BASE_URL = "([^"]+)"/.exec(
    readFileSync(join(sdkRoot, 'constants.ts'), 'utf8'),
  )?.[1]
  if (!baseUrl) throw new Error('constants.ts: no DEFAULT_BASE_URL')

  const document = {
    openapi: '3.1.0',
    info: {
      title: 'Notion API (extracted from @notionhq/client)',
      version,
      description:
        'Written by packages/notion/scripts/extract.ts from the TypeScript of the official ' +
        'Notion SDK. Do not edit. `info.version` is the default Notion-Version of the SDK.',
    },
    servers: [{ url: `${baseUrl}/v1` }],
    paths: fix(paths),
    components: {
      schemas: components,
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
    },
  }
  const report = {
    source: '@notionhq/client api-endpoints/*.ts (makenotion/notion-sdk-js)',
    notionVersion: version,
    baseUrl: `${baseUrl}/v1`,
    endpoints: endpoints.length,
    operations: entries.length,
    inputExtracted: entries.filter(entry => entry.input === 'extracted').length,
    inputPermissive: entries
      .filter(entry => entry.input === 'permissive')
      .map(entry => entry.endpoint),
    outputExtracted: entries.filter(entry => entry.output === 'extracted').length,
    flattenedUnions: entries.filter(entry => entry.variants > 1).map(entry => entry.endpoint),
    sharedSchemas: Object.keys(components).length,
    variantsOfOneOperation: variantsOfOne,
    entries,
  }
  return { document, report }
}

// ───────────────────────────── 6. Main ─────────────────────────────

function main(): number {
  const check = process.argv.includes('--check')
  if (!existsSync(join(sdkRoot, 'api-endpoints'))) {
    console.error(`No Notion SDK at ${sdkRoot}. Set BISCUIT_SCHEMAS.`)
    return 2
  }
  const folder = mkdtempSync(join(tmpdir(), 'biscuit-notion-sdk-'))
  try {
    const files = copySdk(folder)
    const { document, report } = build(folder, files)
    const outputs: [string, string][] = [
      [outFile, `${JSON.stringify(document)}\n`],
      [reportFile, `${JSON.stringify(report, null, 2)}\n`],
    ]
    if (check) {
      const stale = outputs.filter(
        ([path, text]) => !existsSync(path) || readFileSync(path, 'utf8') !== text,
      )
      for (const [path] of stale) console.error(`stale: ${path}`)
      if (stale.length === 0) console.log('notion: the extracted schema is current')
      return stale.length > 0 ? 1 : 0
    }
    mkdirSync(dirname(outFile), { recursive: true })
    for (const [path, text] of outputs) writeFileSync(path, text)
    console.log(
      `notion: ${report.endpoints} endpoints, ${report.operations} operations, ` +
        `${report.inputExtracted} extracted inputs, ${report.inputPermissive.length} permissive, ` +
        `${report.sharedSchemas} shared schemas, ${outputs[0]![1].length} bytes`,
    )
    return 0
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

process.exitCode = main()
