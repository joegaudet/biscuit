import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { alice, API, bob, callerHeader, check, rig } from './helpers.js'

function rpc(method: string, params: unknown = {}, headers: Record<string, string> = {}): Request {
  return new Request(`${API}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
}

const INIT = {
  protocolVersion: '2025-03-26',
  capabilities: {},
  clientInfo: { name: 'test', version: '1.0.0' },
}

describe('the mcp option', () => {
  it('has no MCP endpoint by default', async () => {
    const { handler } = rig()
    const out = await check('POST', `${API}/mcp`, await handler(rpc('initialize', INIT)))
    expect(out.status).toBe(404)
  })

  it('serves MCP at <basePath>/mcp with the authenticate of the handler', async () => {
    const { handlerWith, connect } = rig()
    await connect(alice)
    const handler = handlerWith({ mcp: { name: 'acme-app', actions: ['acme.echo'] } })

    const anonymous = await handler(rpc('initialize', INIT))
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('www-authenticate')).toContain('Bearer')
    await check('POST', `${API}/mcp`, anonymous)

    const init = await check(
      'POST',
      `${API}/mcp`,
      await handler(rpc('initialize', INIT, callerHeader(alice))),
    )
    expect(init.status).toBe(200)
    expect(init.body.result.serverInfo.name).toBe('acme-app')
    expect(init.headers.get('cache-control')).toBe('no-store')

    const tools = await check(
      'POST',
      `${API}/mcp`,
      await handler(rpc('tools/list', {}, callerHeader(alice))),
    )
    const names: string[] = tools.body.result.tools.map((tool: { name: string }) => tool.name)
    expect(names.length).toBeGreaterThan(0)
    expect(names.some(name => name.includes('echo'))).toBe(true)
    expect(names.some(name => name.includes('delete'))).toBe(false)

    // Another tenant gets its own caller: the same endpoint, no shared state.
    const other = await handler(rpc('tools/list', {}, callerHeader(bob)))
    expect(other.status).toBe(200)
    await check('POST', `${API}/mcp`, other)

    const get = await handler(
      new Request(`${API}/mcp`, {
        headers: { ...callerHeader(alice), accept: 'text/event-stream' },
      }),
    )
    expect(get.status).toBe(405)
  })

  it('applies the origin rule and the CORS headers to the MCP endpoint', async () => {
    const { handlerWith } = rig()
    const handler = handlerWith({ mcp: true, cors: { origins: ['https://app.example.com'] } })
    const evil = await check(
      'POST',
      `${API}/mcp`,
      await handler(
        rpc('initialize', INIT, { ...callerHeader(alice), origin: 'https://evil.example' }),
      ),
    )
    expect(evil.status).toBe(403)
    expect(evil.body.code).toBe('CSRF')

    const ok = await handler(
      rpc('initialize', INIT, { ...callerHeader(alice), origin: 'https://app.example.com' }),
    )
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.example.com')
  })

  it('loads @biscuit-ts/mcp only through a dynamic import', () => {
    const built = readFileSync(new URL('../dist/index.js', import.meta.url), 'utf8')
    expect(built).toMatch(/import\(['"]@biscuit-ts\/mcp['"]\)/)
    expect(built).not.toMatch(/^import .*@biscuit-ts\/mcp/m)
    expect(built).not.toMatch(/from\s*["']@biscuit-ts\/mcp["']/)
  })
})
