import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { parity, readOpenApi } from '@biscuit-ts/codegen'
import { FAKE_ACCESS_TOKEN, harness, reply } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { benchdog, OVERRIDES, skipped, undocumented } from '../src/index.js'
import { BASE_URL, benchdogRoutes } from './fake-benchdog.js'

const root = new URL('..', import.meta.url).pathname
const schemaFile = `${root}schema/openapi.yaml`
const connection = { meta: { baseUrl: BASE_URL } }
const byName = new Map(benchdog.actions.map(action => [action.name, action]))

describe('write parity with the OpenAPI document', () => {
  const schema = readOpenApi(readFileSync(schemaFile, 'utf8'), {
    connector: 'benchdog',
    file: schemaFile,
  })

  it('has an action or a skip reason for each of the 65 operations', () => {
    expect(schema).toHaveLength(65)
    expect(parity(schema, benchdog.actions, benchdog.skipped).missing).toEqual([])
  })

  it('skips an operation only with a reason, and never one that has an action', () => {
    const covered = new Set(benchdog.actions.map(action => action.operation))
    for (const [operation, reason] of Object.entries(skipped)) {
      expect(reason.length, operation).toBeGreaterThan(20)
      expect(covered.has(operation), operation).toBe(false)
    }
  })

  it('names each route that the OpenAPI document does not list as undocumented', () => {
    const inSchema = new Set(schema.map(operation => operation.operation))
    const extra = Object.keys(skipped).filter(operation => !inSchema.has(operation))
    expect(extra).toHaveLength(5)
    for (const operation of extra)
      expect(skipped[operation]).toMatch(/^not in the OpenAPI document/)
    for (const operation of undocumented) {
      expect(inSchema.has(operation.operation ?? ''), operation.name).toBe(false)
      expect(operation.description).toContain('not in the OpenAPI document')
    }
  })

  it.skipIf(!existsSync(schemaFile))('has generated files that match the schema', () => {
    const out = execFileSync('pnpm', ['run', 'codegen:check'], { cwd: root, encoding: 'utf8' })
    expect(out).toContain('59 operations, current')
  })
})

describe('risks', () => {
  const risk = (name: string) => byName.get(`benchdog.${name}`)?.risk

  it('labels each change that end users see as public', () => {
    for (const name of ['flags.put', 'flags.kill', 'flags.promote', 'segments.put']) {
      expect(risk(name), name).toBe('public')
    }
    expect(risk('observe.putExperiment')).toBe('public')
    expect(risk('authz.inviteUser')).toBe('public')
  })

  it('labels each delete as destructive, and a decision as write', () => {
    for (const name of [
      'flags.delete',
      'segments.delete',
      'guards.delete',
      'authz.deleteRole',
      'authz.removeUser',
      'observe.deleteSubject',
    ]) {
      expect(risk(name), name).toBe('destructive')
    }
    expect(risk('approvals.decide')).toBe('write')
    expect(risk('authz.explain')).toBe('read')
  })

  it('has the counts that the README states', () => {
    const counts: Record<string, number> = {}
    for (const action of benchdog.actions) counts[action.risk] = (counts[action.risk] ?? 0) + 1
    expect(counts).toEqual({ read: 46, write: 14, public: 6, destructive: 6 })
    expect(benchdog.actions).toHaveLength(72)
  })

  it('has no action for a cron route', () => {
    expect(benchdog.actions.some(action => action.operation?.includes('/cron/'))).toBe(false)
  })
})

describe('overrides', () => {
  it('marks each reviewed action and keeps the rest generated', () => {
    for (const name of Object.keys(OVERRIDES)) {
      expect(byName.get(name)?.generated, name).toBe(false)
      expect(byName.get(name)?.description).toBe(OVERRIDES[name]?.description)
    }
    expect(byName.get('benchdog.authz.listRoles')?.generated).toBe(true)
    expect(Object.keys(OVERRIDES).length).toBeGreaterThanOrEqual(30)
  })

  it('gives the audit list its cursor pagination', () => {
    expect((byName.get('benchdog.audit.list') as { pagination?: unknown }).pagination).toEqual({
      style: 'cursor',
      cursorParam: 'before',
      nextPath: 'next',
      itemsPath: 'entries',
    })
  })
})

describe('requests', () => {
  it('sends the token as a Bearer header, and the source header', async () => {
    const h = await harness(benchdog, {
      connection,
      routes: service => void benchdogRoutes(service),
    })
    await h.run('benchdog.environments.list', {})
    const [request] = h.service.requestsTo('GET', '/environments')
    expect(request?.headers.get('authorization')).toBe(`Bearer ${FAKE_ACCESS_TOKEN}`)
    expect(request?.headers.get('x-benchdog-source')).toBe('external')
    expect(request?.url.href).toBe(`${BASE_URL}/environments`)
    h.verify()
  })

  it('uses the custom header of the connection', async () => {
    const h = await harness(benchdog, {
      connection: { meta: { baseUrl: BASE_URL, authHeader: 'x-api-key', authScheme: '' } },
      routes: service => void benchdogRoutes(service),
    })
    await h.run('benchdog.meta.me', {})
    const [request] = h.service.requestsTo('GET', '/me')
    expect(request?.headers.get('x-api-key')).toBe(FAKE_ACCESS_TOKEN)
    expect(request?.headers.get('authorization')).toBeNull()
  })

  it('returns the ETag with a flag, and sends it back as If-Match', async () => {
    const h = await harness(benchdog, {
      connection,
      routes: service => {
        benchdogRoutes(service)
        service.on('PUT', '/environments/{env}/flags/{key}', request =>
          reply((request.body as { flag: unknown }).flag, { headers: { etag: '"v8"' } }),
        )
      },
    })
    const read = await h.run<{ etag: string; flag: { key: string } }>('benchdog.flags.get', {
      env: 'staging',
      key: 'dark-mode',
    })
    expect(read).toEqual({ etag: '"v2"', flag: { key: 'dark-mode', enabled: false } })
    const out = await h.run('benchdog.flags.put', {
      env: 'staging',
      key: 'dark-mode',
      ifMatch: read.etag,
      flag: { key: 'dark-mode', enabled: true },
      reason: 'Turn it on',
    })
    expect(out).toEqual({
      applied: true,
      result: { key: 'dark-mode', enabled: true },
      etag: '"v8"',
    })
    const [request] = h.service.requestsTo('PUT', '/environments/{env}/flags/{key}')
    expect(request?.headers.get('if-match')).toBe('"v2"')
    expect(request?.body).toEqual({
      flag: { key: 'dark-mode', enabled: true },
      reason: 'Turn it on',
    })
  })

  it('shows the approval of Benchdog when a protected environment answers 202', async () => {
    const approval = {
      id: 'a-1',
      environment: 'production',
      state: 'pending',
      requestedBy: 'alice',
      change: { kind: 'deleteFlag', key: 'old-banner' },
    }
    const h = await harness(benchdog, {
      connection,
      routes: service =>
        void service.on('DELETE', '/environments/{env}/flags/{key}', () =>
          reply(approval, { status: 202 }),
        ),
    })
    const out = await h.run<{ applied: boolean; benchdogApproval: unknown; note: string }>(
      'benchdog.flags.delete',
      { env: 'production', key: 'old-banner', reason: 'Not used' },
    )
    expect(out.applied).toBe(false)
    expect(out.benchdogApproval).toEqual(approval)
    expect(out.note).toContain('waits for an approval in Benchdog')
    const [request] = h.service.requestsTo('DELETE', '/environments/{env}/flags/{key}')
    expect(request?.query.get('reason')).toBe('Not used')
  })

  it('reports an applied delete with no body', async () => {
    const h = await harness(benchdog, {
      connection,
      routes: service => void service.on('DELETE', '/environments/{env}/segments/{name}'),
    })
    expect(
      await h.run('benchdog.segments.delete', { env: 'staging', name: 'staff', reason: 'Old' }),
    ).toEqual({ applied: true })
  })

  it('refuses a write with no reason before any request', async () => {
    const h = await harness(benchdog, { connection })
    await expect(
      h.run('benchdog.flags.kill', { env: 'production', key: 'new-checkout' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(h.service.requests).toHaveLength(0)
  })

  it('removes the secret of a webhook channel from the alerts', async () => {
    const h = await harness(benchdog, {
      connection,
      routes: service =>
        void service.on('GET', '/observe/alerts', {
          rules: [],
          channels: [
            {
              id: 'ops',
              name: 'Ops',
              kind: 'webhook',
              target: 'https://x.invalid',
              secret: 'whsec_fake_123456',
            },
            { id: 'chat', name: 'Chat', kind: 'slack', target: 'https://y.invalid' },
          ],
          active: {},
          email: false,
        }),
    })
    const out = await h.run('benchdog.observe.getAlerts', { environment: 'production' })
    expect(JSON.stringify(out)).not.toContain('whsec_fake_123456')
    expect((out as { channels: unknown[] }).channels[0]).toMatchObject({
      id: 'ops',
      hasSecret: true,
    })
  })

  it('runs an undocumented route with its body and path', async () => {
    const h = await harness(benchdog, {
      connection,
      routes: service =>
        void service.on('PUT', '/observe/issues/{fingerprint}', request => request.body),
    })
    await h.run('benchdog.observe.setIssueState', {
      fingerprint: 'abc123',
      environment: 'production',
      state: 'resolved',
      release: '1.4.0',
      reason: 'Fixed',
    })
    const [request] = h.service.requestsTo('PUT', '/observe/issues/{fingerprint}')
    expect(request?.params.fingerprint).toBe('abc123')
    expect(request?.body).toEqual({
      environment: 'production',
      state: 'resolved',
      release: '1.4.0',
      reason: 'Fixed',
    })
  })
})
