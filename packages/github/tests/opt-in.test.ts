// ANS-4 of the plan: the actions that return a secret are not in the default set.
import { createMcpServer } from '@biscuit-ts/mcp'
import { harness } from '@biscuit-ts/test-support'
import { createTools } from '@biscuit-ts/tools'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { createGithub, github, operations, optIn, skipped } from '../src/index.js'
import { actions as actionsGroup } from '../src/.generated/actions/entry.js'
import { actions as appsGroup } from '../src/.generated/apps/entry.js'

const NAMES = Object.keys(optIn)
const REGISTRATION = 'github.actions.createRegistrationTokenForRepo'

describe('opt-in actions', () => {
  it('lists the actions that return a secret, each with a reason', () => {
    expect([...NAMES].sort()).toEqual([
      'github.actions.createRegistrationTokenForOrg',
      'github.actions.createRegistrationTokenForRepo',
      'github.actions.createRemoveTokenForOrg',
      'github.actions.createRemoveTokenForRepo',
      'github.actions.generateRunnerJitconfigForOrg',
      'github.actions.generateRunnerJitconfigForRepo',
      'github.apps.createFromManifest',
    ])
    for (const reason of Object.values(optIn)) expect(reason.length).toBeGreaterThan(20)
    // Codegen still writes each one: parity with the schema stays.
    const generated = new Set(operations.map(operation => operation.name))
    expect(NAMES.filter(name => !generated.has(name))).toEqual([])
  })

  it('keeps them out of the default connector, with a reason in `skipped`', () => {
    const names = new Set(github.actions.map(action => action.name))
    expect(NAMES.filter(name => names.has(name))).toEqual([])
    const ids = operations.filter(operation => NAMES.includes(operation.name))
    for (const operation of ids) {
      expect(github.skipped?.[operation.operation!], operation.name).toBe(optIn[operation.name])
    }
    expect(Object.keys(github.skipped ?? {})).toHaveLength(Object.keys(skipped).length + 7)
  })

  it('keeps them out of the group modules', () => {
    const names = [...actionsGroup, ...appsGroup].map(action => action.name)
    expect(names.filter(name => NAMES.includes(name))).toEqual([])
    expect(actionsGroup).toHaveLength(194)
    expect(actionsGroup.every(action => action.name.startsWith('github.actions.'))).toBe(true)
  })

  it('keeps them out of the tools and the MCP server of the default connector', async () => {
    const h = await harness(github, { connection: { kind: 'user', account: 'octocat' } })

    // Each action as one tool.
    const tools = createTools(h.biscuit, { caller: h.caller, actions: ['github.*'] })
    expect(tools.filter(tool => tool.action !== undefined)).toHaveLength(github.actions.length)
    expect(tools.filter(tool => NAMES.includes(tool.action ?? ''))).toEqual([])
    // A name of the opt-in list is not an action of this runtime.
    expect(() => createTools(h.biscuit, { caller: h.caller, actions: [REGISTRATION] })).toThrow(
      /No action matches/,
    )

    // The two discovery tools do not reach them.
    const find = tools.find(tool => tool.name === 'biscuit_find_actions')!
    const found = await find.execute({ query: 'runner registration token jitconfig', limit: 50 })
    const hits = (found.structured['actions'] as { action: string }[]).map(hit => hit.action)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.filter(name => NAMES.includes(name))).toEqual([])
    const run = tools.find(tool => tool.name === 'biscuit_run_action')!
    const refused = await run.execute({
      action: REGISTRATION,
      input: { owner: 'octocat', repo: 'Hello-World' },
    })
    expect(refused.isError).toBe(true)
    expect(h.service.requests).toHaveLength(0)

    // The MCP server lists the same tools.
    const server = createMcpServer(h.biscuit, { caller: h.caller, actions: ['github.*'] })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    const client = new Client({ name: 'test', version: '1.0.0' })
    await client.connect(clientSide)
    const { tools: listed } = await client.listTools()
    expect(listed).toHaveLength(tools.length)
    const toolNames = new Set(tools.filter(tool => tool.action).map(tool => tool.name))
    expect(
      listed.filter(tool => /RegistrationToken|RemoveToken|Jitconfig|FromManifest/.test(tool.name)),
    ).toEqual([])
    expect(listed.filter(tool => toolNames.has(tool.name))).toHaveLength(github.actions.length)
  })

  it('adds one that the host app names', async () => {
    const connector = createGithub({ optIn: [REGISTRATION] })
    expect(connector.actions).toHaveLength(github.actions.length + 1)
    expect(Object.keys(connector.skipped ?? {})).toHaveLength(Object.keys(skipped).length + 6)

    const h = await harness(connector, {
      connection: { kind: 'user', account: 'octocat' },
      routes: service =>
        service.on('POST', '/repos/{owner}/{repo}/actions/runners/registration-token', {
          token: 'fake-registration-token',
          expires_at: '2999-01-01T00:00:00Z',
        }),
    })
    const [tool] = createTools(h.biscuit, {
      caller: h.caller,
      actions: [REGISTRATION],
      discovery: false,
      mirror: false,
      redactSecrets: false,
    })
    expect(tool).toMatchObject({ action: REGISTRATION, risk: 'write' })
    const result = await tool!.execute({ owner: 'octocat', repo: 'Hello-World' })
    expect(result.isError).toBe(false)
    expect(result.text).toContain('fake-registration-token')
    expect(h.service.requests[0]?.url.pathname).toBe(
      '/repos/octocat/Hello-World/actions/runners/registration-token',
    )
  })

  it('refuses a name that is not an opt-in action', () => {
    expect(() => createGithub({ optIn: ['github.issues.create'] })).toThrow(
      expect.objectContaining({ code: 'CONFIG' }),
    )
  })
})
