import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  createToolNames,
  META_TOOL_NAMES,
  stableHash,
  toolName,
  TOOL_NAME_PATTERN,
} from '../src/index.js'

const GITHUB_SCHEMA = '/home/user/biscuit-schemas/github/api.github.com.json'

/** The real action names of GitHub, from codegen and the published OpenAPI file. */
export async function githubNames(): Promise<string[] | undefined> {
  if (!existsSync(GITHUB_SCHEMA)) return undefined
  try {
    const { readOpenApi } = await import('@biscuit-ts/codegen')
    const operations = readOpenApi(JSON.parse(readFileSync(GITHUB_SCHEMA, 'utf8')), {
      connector: 'github',
    })
    return operations.map(operation => operation.name)
  } catch {
    return undefined
  }
}

function synthetic(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) =>
      `github.group${index % 40}.listSelectedRepositoriesEnabledForOrganizationWithAVeryLongName${index}`,
  )
}

function check(names: readonly string[]): void {
  const map = createToolNames(names, { reserved: META_TOOL_NAMES })
  const tools = map.entries.map(([, tool]) => tool)
  expect(tools).toHaveLength(names.length)
  expect(new Set(tools).size).toBe(names.length)
  for (const [action, tool] of map.entries) {
    expect(tool).toMatch(TOOL_NAME_PATTERN)
    expect(map.actionName(tool)).toBe(action)
    expect(map.toolName(action)).toBe(tool)
  }
}

describe('tool names', () => {
  it('maps dots to underscores', () => {
    expect(toolName('github.issues.create')).toBe('github_issues_create')
    const map = createToolNames(['github.issues.create', 'slack.chat.postMessage'])
    expect(map.toolName('github.issues.create')).toBe('github_issues_create')
    expect(map.actionName('slack_chat_postMessage')).toBe('slack.chat.postMessage')
    expect(map.actionName('nope')).toBeUndefined()
    expect(() => map.toolName('nope')).toThrow(/No tool name/)
  })

  it('shortens a long name with a stable hash of the full name', () => {
    const long = `github.actions.${'a'.repeat(80)}`
    const name = toolName(long)
    expect(name).toHaveLength(64)
    expect(name).toMatch(TOOL_NAME_PATTERN)
    expect(name.endsWith(`_${stableHash(long).slice(0, 8)}`)).toBe(true)
    expect(toolName(long)).toBe(name)
    expect(toolName(`${long}b`)).not.toBe(name)
    // The hash is a fixed function: this value must not change between releases.
    expect(stableHash('github.issues.create')).toBe(stableHash('github.issues.create'))
    expect(stableHash('a')).toBe('af63dc4c8601ec8c')
  })

  it('gives each name of a clash a hash suffix, whatever the order', () => {
    const names = ['a.b_c', 'a_b.c', 'a.b.c', 'x.y.z']
    const one = createToolNames(names)
    const two = createToolNames([...names].reverse())
    for (const name of names) expect(one.toolName(name)).toBe(two.toolName(name))
    expect(one.toolName('x.y.z')).toBe('x_y_z')
    expect(one.toolName('a.b.c')).toMatch(/^a_b_c_[0-9a-f]{8}$/)
    check(names)
  })

  it('keeps the reserved names free', () => {
    const map = createToolNames(['biscuit.run.action', 'biscuit.query'], {
      reserved: META_TOOL_NAMES,
    })
    expect(map.toolName('biscuit.run.action')).toMatch(/^biscuit_run_action_[0-9a-f]{8}$/)
    expect(map.toolName('biscuit.query')).toMatch(/^biscuit_query_[0-9a-f]{8}$/)
  })

  it('handles characters outside the pattern and an empty name', () => {
    check(['acme.größe.set', 'acme.gr__e.set', 'acme.a b.c', 'acme.a/b.c', ''])
  })

  it('gives 1,300 long synthetic names valid, unique names', () => {
    check(synthetic(1300))
  })

  it('gives each real GitHub action a valid, unique name', async ctx => {
    const names = await githubNames()
    if (names === undefined) return ctx.skip()
    expect(names.length).toBeGreaterThan(1000)
    expect(names.some(name => name.length > 64)).toBe(true)
    check(names)
    const map = createToolNames(names, { reserved: META_TOOL_NAMES })
    expect(map.toolName('github.issues.create')).toBe('github_issues_create')
  })
})
