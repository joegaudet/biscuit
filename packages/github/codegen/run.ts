// Writes `src/.generated` from the GitHub OpenAPI description.
//
//   node codegen/run.ts           writes the files
//   node codegen/run.ts --check   writes nothing, and fails when the files are stale
//
// It runs `@biscuit-ts/codegen` with `biscuit.codegen.ts`, then:
// 1. sets `identities: ['user']` where `x-github.enabledForGitHubApps` is `false`,
// 2. applies the reviewed actions of `overrides.ts`,
// 3. writes one folder for each group, each with its own `defs.ts`. So
//    `@biscuit-ts/github/actions/issues` (the `entry.ts` of the folder) loads the issue schemas and no other group.
//    The `actions` of an entry leave the opt-in actions of `src/opt-in.ts` out.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  emitManifest,
  emitTypes,
  generate,
  GENERATED_HEADER,
  staleFiles,
  writeFiles,
} from '@biscuit-ts/codegen'
import type { OperationManifest, RestOperation } from '@biscuit-ts/core'
import config from './biscuit.codegen.ts'
import { OVERRIDES } from './overrides.ts'
import { inDefaultSet, optIn } from '../src/opt-in.ts'

const here = import.meta.dirname
const check = process.argv.includes('--check')
const out = resolve(here, config.out)
const schemaPath = resolve(here, config.source.path)

if (!existsSync(schemaPath)) {
  console.error(`The schema file is absent: ${schemaPath}. Set BISCUIT_SCHEMAS.`)
  process.exit(2)
}

const started = Date.now()
const { operations: read, warnings } = generate(config, here)
for (const warning of warnings) console.error(`warning: ${warning}`)

// 1. Identities. The schema has no auth data. `x-github.enabledForGitHubApps: false` means
//    that an installation token cannot call the operation.
interface RawOperation {
  readonly 'x-github'?: { readonly enabledForGitHubApps?: boolean }
}
const document = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
  paths: Record<string, Record<string, RawOperation>>
}
const userOnly = new Set<string>()
for (const [path, item] of Object.entries(document.paths)) {
  for (const [method, operation] of Object.entries(item)) {
    if (operation?.['x-github']?.enabledForGitHubApps === false) {
      userOnly.add(`${method.toUpperCase()} ${path}`)
    }
  }
}

// 2. The reviewed actions.
const unused = new Set(Object.keys(OVERRIDES))
const operations: OperationManifest[] = read.map(operation => {
  const rest = operation as RestOperation
  const override = OVERRIDES[rest.name]
  unused.delete(rest.name)
  if (override && override.risk !== rest.risk) {
    throw new Error(`${rest.name}: overrides.ts says ${override.risk}, riskOf says ${rest.risk}.`)
  }
  // Some operations of the schema have a summary and no description. An agent picks a tool
  // by the description, so it then says where the call goes.
  const thin = rest.description.trim().length < 20 || rest.description.trim() === rest.title.trim()
  return {
    ...rest,
    ...(thin
      ? { description: `${rest.title.replace(/\.$/, '')}. Calls ${rest.method} ${rest.path}.` }
      : {}),
    ...(userOnly.has(rest.operation ?? '') ? { identities: ['user'] as const } : {}),
    ...(override
      ? {
          title: override.title,
          description: override.description,
          generated: false,
          ...(override.pagination ? { pagination: override.pagination } : {}),
        }
      : {}),
  }
})
if (unused.size > 0) {
  throw new Error(
    `overrides.ts names actions that the schema does not have: ${[...unused].join(', ')}`,
  )
}

const absent = Object.keys(optIn).filter(name => !operations.some(item => item.name === name))
if (absent.length > 0) {
  throw new Error(`opt-in.ts names actions that the schema does not have: ${absent.join(', ')}`)
}

// 3. One folder for each group.
const kebab = (name: string): string => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)
const groups = new Map<string, OperationManifest[]>()
for (const operation of operations) {
  const group = operation.name.split('.')[1]!
  if (!groups.has(group)) groups.set(group, [])
  groups.get(group)!.push(operation)
}

const folders = new Map<string, Map<string, string>>()
for (const [group, list] of groups) {
  const files = emitManifest(list, { defs: 'shared', group: () => group })
  // A group with an opt-in action gives it in `operations` and not in `actions`.
  const inSet = list.filter(inDefaultSet)
  const partial = inSet.length < list.length
  files.set(
    'entry.ts',
    `${GENERATED_HEADER}\n` +
      `import { actionsFrom, type Action } from '@biscuit-ts/core'\n` +
      (partial ? `import { inDefaultSet } from '../../opt-in.js'\n` : '') +
      `import { operations } from './index.js'\n\n` +
      `export { operations }\n\n` +
      (partial
        ? `/**\n * The ${inSet.length} actions of the group \`${group}\` in the default set. ` +
          `Opt-in actions that only\n * \`operations\` has: ${list.length - inSet.length}. See \`optIn\` of \`@biscuit-ts/github\`.\n */\n` +
          `export const actions: readonly Action[] = actionsFrom(operations.filter(inDefaultSet))\n`
        : `/** The ${list.length} actions of the group \`${group}\`. */\n` +
          `export const actions: readonly Action[] = actionsFrom(operations)\n`),
  )
  folders.set(kebab(group), files)
}

const names = [...groups.keys()]
const root = new Map<string, string>()
root.set('types.ts', emitTypes(operations))
root.set(
  'index.ts',
  `${GENERATED_HEADER}\n` +
    `import type { OperationManifest } from '@biscuit-ts/core'\n` +
    names
      .map(name => `import { operations as ${name} } from './${kebab(name)}/index.js'\n`)
      .join('') +
    `\nexport type * from './types.js'\n` +
    `\n/** The operations of each group. The key is the second part of the action name. */\n` +
    `export const groups = {\n${names.map(name => `  ${name},\n`).join('')}} as const\n` +
    `\n/** Each generated operation, group after group. */\n` +
    `export const operations: readonly OperationManifest[] = Object.values(groups).flat()\n`,
)
folders.set('', root)

// Folders of a group that the schema does not have any more.
const orphans = existsSync(out)
  ? readdirSync(out, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !folders.has(entry.name))
      .filter(entry => {
        const index = join(out, entry.name, 'index.ts')
        return existsSync(index) && readFileSync(index, 'utf8').startsWith(GENERATED_HEADER)
      })
      .map(entry => entry.name)
  : []

let bytes = 0
const stale: string[] = orphans.map(name => `${name}/`)
for (const [folder, files] of folders) {
  for (const source of files.values()) bytes += source.length
  const target = join(out, folder)
  const changed = check ? staleFiles(target, files) : writeFiles(target, files)
  stale.push(...changed.map(name => join(folder, name)))
}
if (!check) for (const name of orphans) rmSync(join(out, name), { recursive: true })

const summary =
  `github: ${operations.length} operations, ${groups.size} groups, ` +
  `${(bytes / 1e6).toFixed(2)} MB, ${Date.now() - started} ms`
if (check && stale.length > 0) {
  for (const name of stale) console.error(`stale: ${name}`)
  console.error(`${stale.length} generated file(s) are stale. Run the codegen script.`)
  process.exit(1)
}
console.log(check ? `${summary}, current` : `${summary}, ${stale.length} changed`)
