import { readFileSync } from 'node:fs'
import { BiscuitError, type BiscuitErrorCode } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import {
  envSecrets,
  HttpError,
  matchRoute,
  openApiDocument,
  PROBLEMS,
  routes,
  secretKey,
  tillSecrets,
  toProblem,
} from '../src/index.js'
import { ACCESS_TOKEN } from './helpers.js'

describe('problems', () => {
  const expected: Record<BiscuitErrorCode, number> = {
    NOT_FOUND: 404,
    INVALID_INPUT: 400,
    REFUSED: 403,
    NO_POLICY: 403,
    NO_CONNECTION: 409,
    NEEDS_REAUTH: 409,
    RATE_LIMITED: 429,
    WEBHOOK_SIGNATURE: 401,
    UPSTREAM: 502,
    CONFIG: 500,
  }

  it.each(Object.entries(expected))('maps %s to %i', (code, status) => {
    const { problem } = toProblem(new BiscuitError(code as BiscuitErrorCode, 'The message.'))
    expect(problem.status).toBe(status)
    expect(problem.code).toBe(code)
    expect(problem.title).toBe(PROBLEMS[code as BiscuitErrorCode].title)
    expect(problem.type).toBe(
      `https://ember-workbench.dev/biscuit/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    )
    expect(problem.detail).toBe(
      status === 500 ? 'The server could not handle the request.' : 'The message.',
    )
  })

  it('gives the issues of an invalid input', () => {
    const { problem } = toProblem(
      new BiscuitError('INVALID_INPUT', 'Bad.', {
        details: { errors: [{ path: '/title', message: 'Too short.' }, { nope: 1 }] },
      }),
    )
    expect(problem.errors).toEqual([{ path: '/title', message: 'Too short.' }])
  })

  it('gives the status of the service and the wait, and no other detail', () => {
    const upstream = toProblem(
      new BiscuitError('UPSTREAM', 'The service failed.', {
        status: 503,
        details: { method: 'GET', url: 'https://x.test/a', body: 'private text' },
      }),
    )
    expect(upstream.problem).toEqual({
      type: 'https://ember-workbench.dev/biscuit/problems/upstream',
      title: 'The service failed',
      status: 502,
      detail: 'The service failed.',
      code: 'UPSTREAM',
      upstreamStatus: 503,
    })
    const limited = toProblem(
      new BiscuitError('RATE_LIMITED', 'Wait.', {
        details: { rateLimit: { remaining: 0, resetAt: '2026-12-11T00:01:00.000Z' } },
      }),
      () => new Date('2026-12-11T00:00:00.000Z'),
    )
    expect(limited.headers['retry-after']).toBe('60')
    expect(limited.problem.rateLimit).toEqual({ remaining: 0, resetAt: '2026-12-11T00:01:00.000Z' })
  })

  it('hides the text of an unknown error and of a config error', () => {
    for (const error of [
      new Error(`secret ${ACCESS_TOKEN}`),
      new BiscuitError('CONFIG', `Missing ${ACCESS_TOKEN}`),
      new HttpError('INTERNAL', `oops ${ACCESS_TOKEN}`),
      'a string',
    ]) {
      const { problem } = toProblem(error)
      expect(problem.status).toBe(500)
      expect(JSON.stringify(problem)).not.toContain(ACCESS_TOKEN)
    }
  })
})

describe('the route table', () => {
  it('has one id for each route, and each route matches itself', () => {
    expect(new Set(routes.map(route => route.id)).size).toBe(routes.length)
    for (const route of routes) {
      const match = matchRoute(route.method, route.path.replaceAll(/\{[^}]+\}/g, 'x'))
      expect(match.kind === 'match' && match.route.id, route.id).toBe(route.id)
    }
    expect(matchRoute('GET', '/connections/a%2Fb')).toMatchObject({ params: { id: 'a/b' } })
    expect(matchRoute('PUT', '/health')).toEqual({ kind: 'method', allow: ['GET'] })
    expect(matchRoute('GET', '/x/y/z/1/2')).toEqual({ kind: 'none' })
  })
})

describe('openApiDocument', () => {
  const document = openApiDocument() as {
    paths: Record<string, Record<string, { operationId: string; security?: unknown[] }>>
    components: { schemas: Record<string, unknown> }
  }

  it('has each route of the table, and nothing else', () => {
    const operations = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item).map(
        ([method, op]) => `${method.toUpperCase()} ${path} ${op.operationId}`,
      ),
    )
    expect(operations.sort()).toEqual(
      routes.map(route => `${route.method} ${route.path} ${route.id}`).sort(),
    )
  })

  it('marks the routes that need no caller', () => {
    expect(document.paths['/health']?.get?.security).toEqual([])
    expect(document.paths['/webhooks/{connector}']?.post?.security).toEqual([])
    expect(document.paths['/connectors']?.get?.security).toBeUndefined()
  })

  it('has a target for each $ref', () => {
    const refs = [...JSON.stringify(document).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g)]
    expect(refs.length).toBeGreaterThan(20)
    for (const [, name] of refs) expect(document.components.schemas[name as string]).toBeDefined()
  })

  it('is the same as the openapi.json file of the package', () => {
    const file = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'))
    // Run `pnpm --filter @biscuit-ts/server build` when this fails.
    expect(file).toEqual(JSON.parse(JSON.stringify(openApiDocument())))
  })
})

describe('secret sources', () => {
  it('names the key of a secret', () => {
    expect(secretKey('github', 'clientSecret')).toBe('BISCUIT_GITHUB_CLIENT_SECRET')
    expect(secretKey('github', 'clientId')).toBe('BISCUIT_GITHUB_CLIENT_ID')
    expect(secretKey('slack', 'signingSecret')).toBe('BISCUIT_SLACK_SIGNING_SECRET')
    expect(secretKey('my-app', 'webhook.secret', 'X_')).toBe('X_MY_APP_WEBHOOK_SECRET')
    expect(secretKey('github', 'appPrivateKeyV2')).toBe('BISCUIT_GITHUB_APP_PRIVATE_KEY_V2')
  })

  it('reads the env vars', async () => {
    const secrets = envSecrets({
      env: { BISCUIT_GITHUB_CLIENT_SECRET: 's3', BISCUIT_GITHUB_EMPTY: '' },
    })
    expect(await secrets('github', 'clientSecret')).toBe('s3')
    expect(await secrets('github', 'empty')).toBeUndefined()
    expect(await secrets('github', 'missing')).toBeUndefined()
    const other = envSecrets({ prefix: 'APP_', env: { APP_GITHUB_CLIENT_ID: 'id' } })
    expect(await other('github', 'clientId')).toBe('id')
  })

  it('reads process.env at each call', async () => {
    const secrets = envSecrets()
    expect(await secrets('unit', 'liveKey')).toBeUndefined()
    process.env.BISCUIT_UNIT_LIVE_KEY = 'now'
    try {
      expect(await secrets('unit', 'liveKey')).toBe('now')
    } finally {
      delete process.env.BISCUIT_UNIT_LIVE_KEY
    }
  })

  it('reads a loaded Till env, with live changes', async () => {
    // The shape of `await load(manifest)` of @till-ts/node: typed properties and controls.
    const env = {
      BISCUIT_GITHUB_CLIENT_SECRET: 'from-till',
      BISCUIT_SLACK_PORT: 8080,
      BISCUIT_SLACK_BASE_URL: new URL('https://slack.test/api'),
      environment: 'production',
      on: () => () => {},
    }
    const secrets = tillSecrets(env)
    expect(await secrets('github', 'clientSecret')).toBe('from-till')
    expect(await secrets('slack', 'port')).toBe('8080')
    expect(await secrets('slack', 'baseUrl')).toBe('https://slack.test/api')
    expect(await secrets('github', 'missing')).toBeUndefined()
    env.BISCUIT_GITHUB_CLIENT_SECRET = 'rotated'
    expect(await secrets('github', 'clientSecret')).toBe('rotated')
    expect(await tillSecrets({ APP_X_KEY: 'k' }, { prefix: 'APP_' })('x', 'key')).toBe('k')
  })
})
