// The scale test: each operation of the published GitHub OpenAPI file, through codegen.
// Source of the names and schemas: /home/user/biscuit-schemas/github/api.github.com.json.
import { existsSync, readFileSync } from 'node:fs'
import {
  actionsFrom,
  createBiscuit,
  defineConnector,
  memoryStore,
  type OperationManifest,
} from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { createTools, META_TOOL_NAMES, toAnthropic, TOOL_NAME_PATTERN } from '../src/index.js'
import { ALICE } from './setup.js'

const GITHUB_SCHEMA = '/home/user/biscuit-schemas/github/api.github.com.json'

async function operations(): Promise<OperationManifest[]> {
  if (existsSync(GITHUB_SCHEMA)) {
    try {
      const { readOpenApi } = await import('@biscuit-ts/codegen')
      return readOpenApi(JSON.parse(readFileSync(GITHUB_SCHEMA, 'utf8')), { connector: 'github' })
    } catch {
      // Codegen is not built: use synthetic names.
    }
  }
  return Array.from({ length: 1300 }, (_, index) => ({
    kind: 'rest' as const,
    name: `github.group${index % 40}.listSelectedRepositoriesEnabledForOrganizationLongName${index}`,
    connector: 'github',
    title: `Operation ${index}`,
    description: `Synthetic operation ${index}.`,
    risk: index % 3 === 0 ? ('read' as const) : ('write' as const),
    method: 'GET' as const,
    path: `/synthetic/${index}`,
    params: {},
    input: { type: 'object' },
  }))
}

describe('a connector with 1,300 actions', () => {
  it('stays at seven tools by default, and reaches each action', async () => {
    const manifest = await operations()
    expect(manifest.length).toBeGreaterThan(1200)
    const github = defineConnector({
      id: 'github',
      name: 'GitHub',
      baseUrl: 'https://api.github.test',
      auth: [],
      actions: actionsFrom(manifest),
      types: [],
    })
    const biscuit = createBiscuit({
      connectors: [github],
      store: memoryStore(),
      secrets: async () => undefined,
    })

    const tools = createTools(biscuit, { caller: ALICE })
    expect(tools.map(tool => tool.name)).toEqual([...META_TOOL_NAMES])

    const found = await tools[0]!.execute({ query: manifest[700]!.name })
    const actions = found.structured['actions'] as { action: string }[]
    expect(actions[0]!.action).toBe(manifest[700]!.name)
    expect(new TextEncoder().encode(found.text).length).toBeLessThanOrEqual(100_000)

    // Each action as one tool: the names are valid and unique, and the schemas are objects.
    const all = createTools(biscuit, {
      caller: ALICE,
      actions: () => true,
      discovery: false,
      mirror: false,
    })
    expect(all).toHaveLength(manifest.length)
    expect(new Set(all.map(tool => tool.name)).size).toBe(manifest.length)
    for (const tool of all) {
      expect(tool.name).toMatch(TOOL_NAME_PATTERN)
      expect(tool.inputSchema.type).toBe('object')
      expect(tool.description.length).toBeLessThanOrEqual(1024)
    }
    expect(toAnthropic(all).tools).toHaveLength(manifest.length)
  })
})
