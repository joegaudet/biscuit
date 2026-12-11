import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { paginate, type Action, type RestOperation } from '@biscuit-ts/core'
import { askFor, harness, linkHeaderPages } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { github, githubConnector, groups, operations, skipped } from '../src/index.js'
import { actions as issueActions } from '../src/.generated/issues/entry.js'
import { body, fixtures } from './helpers.js'

const SCHEMA = join(
  process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas',
  'github/api.github.com.json',
)
const root = join(import.meta.dirname, '..')
const rest = operations as readonly RestOperation[]
const byName = new Map(
  github.actions.map(action => [action.name, action as Action & Partial<RestOperation>]),
)
const action = (name: string) => {
  const found = byName.get(name)
  if (!found) throw new Error(`No action ${name}.`)
  return found
}

function count<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1
  return out
}

describe('generated actions', () => {
  it('has one action for each operation but the seven opt-in ones, and the two GraphQL actions', () => {
    expect(operations).toHaveLength(1288)
    expect(github.actions).toHaveLength(1283)
    expect(Object.keys(groups)).toHaveLength(48)
    expect(Object.keys(skipped)).toHaveLength(6)
    expect(new Set(github.actions.map(item => item.name)).size).toBe(1283)
  })

  it('names each action in camel case, by group', () => {
    for (const operation of operations)
      expect(operation.name).toMatch(/^github\.[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/)
    expect(action('github.issues.listForRepo').operation).toBe('GET /repos/{owner}/{repo}/issues')
  })

  it('carries these risks', () => {
    expect(count(github.actions, item => item.risk)).toEqual({
      read: 677,
      write: 367,
      destructive: 205,
      public: 34,
    })
  })

  it('gives each write a risk by rule: a read is a GET, or one of five POSTs that change nothing', () => {
    const readWrites = rest.filter(
      operation => operation.risk === 'read' && operation.method !== 'GET',
    )
    expect(readWrites.map(operation => operation.name).sort()).toEqual([
      'github.markdown.render',
      'github.markdown.renderRaw',
      'github.orgs.listAttestationsBulk',
      'github.repos.generateReleaseNotes',
      'github.users.listAttestationsBulk',
    ])
    expect(
      rest.filter(operation => operation.method === 'GET' && operation.risk !== 'read'),
    ).toEqual([])
    // Each DELETE is destructive, but the eight that only switch a flag back.
    const mild = rest.filter(
      operation => operation.method === 'DELETE' && operation.risk !== 'destructive',
    )
    expect(mild.map(operation => `${operation.name} ${operation.risk}`).sort()).toEqual([
      'github.activity.unstarRepoForAuthenticatedUser write',
      'github.apps.unsuspendInstallation write',
      'github.gists.unstar write',
      'github.issues.unlock write',
      'github.issues.unpinComment write',
      'github.orgs.unblockUser write',
      'github.users.unblock write',
      'github.users.unfollow write',
    ])
    for (const name of [
      'pulls.merge',
      'repos.transfer',
      'repos.delete',
      'git.deleteRef',
      'actions.cancelWorkflowRun',
      'issues.removeLabel',
    ]) {
      expect(action(`github.${name}`).risk, name).toBe('destructive')
    }
    for (const name of [
      'issues.createComment',
      'pulls.createReview',
      'pulls.requestReviewers',
      'reactions.createForIssue',
      'repos.createRelease',
      'repos.createCommitComment',
      'orgs.createInvitation',
    ]) {
      expect(action(`github.${name}`).risk, name).toBe('public')
    }
    // ANS-3 of the plan: a new issue is a `write`, not a `public` write.
    for (const name of [
      'issues.create',
      'issues.update',
      'issues.addLabels',
      'repos.createOrUpdateFileContents',
      'git.createRef',
    ]) {
      expect(action(`github.${name}`).risk, name).toBe('write')
    }
    // The name has "remove", but the call creates a token.
    expect(
      rest.find(operation => operation.name === 'github.actions.createRemoveTokenForOrg')?.risk,
    ).toBe('write')
  })

  it('limits the operations that are not enabled for GitHub Apps to user connections', () => {
    const userOnly = rest.filter(operation => operation.identities !== undefined)
    expect(userOnly).toHaveLength(260)
    for (const operation of userOnly) expect(operation.identities).toEqual(['user'])
    expect(action('github.issues.listForAuthenticatedUser').identities).toEqual(['user'])
    expect(action('github.issues.listForRepo').identities).toBeUndefined()
  })

  it('has reviewed actions with generated: false', () => {
    const reviewed = github.actions.filter(item => item.generated === false)
    // 40 REST actions of codegen/overrides.ts, and the two GraphQL actions.
    expect(reviewed).toHaveLength(42)
    expect(action('github.issues.createComment')).toMatchObject({
      title: 'Comment on an issue or a pull request',
      risk: 'public',
      generated: false,
    })
    expect(action('github.repos.delete').generated).toBe(true)
    for (const item of reviewed) expect(item.description.length, item.name).toBeGreaterThan(40)
  })

  it('finds pagination: page, and the Link header for cursor lists', () => {
    expect(count(rest, operation => operation.pagination?.style ?? 'none')).toEqual({
      none: 986,
      page: 249,
      'link-header': 53,
    })
    expect(action('github.dependabot.listAlertsForRepo').pagination).toEqual({
      style: 'link-header',
    })
    expect(action('github.search.issuesAndPullRequests').pagination).toEqual({
      style: 'page',
      pageParam: 'page',
      sizeParam: 'per_page',
    })
  })

  it('has no credential and no API-version key in any input', () => {
    for (const operation of rest) {
      for (const key of Object.keys(operation.params))
        expect(key.toLowerCase(), operation.name).not.toMatch(
          /^(authorization|x-github-api-version|access_token)$/,
        )
    }
    expect(github.headers).toEqual({
      accept: 'application/vnd.github+json',
      'user-agent': 'biscuit-github',
    })
  })

  it('exports a group on its own, and a connector with a part of the actions', () => {
    expect(issueActions).toHaveLength(66)
    expect(issueActions.every(item => item.name.startsWith('github.issues.'))).toBe(true)
    const small = githubConnector({ actions: issueActions })
    expect(small.actions).toHaveLength(68)
    expect(small.sync).toHaveLength(5)
    expect(small.skipped).toBeUndefined()
  })
})

describe('generated actions: against the schema', () => {
  const present = existsSync(SCHEMA)
  if (!present)
    process.stderr.write(
      `SKIPPED: the GitHub schema checks. The schema file is absent: ${SCHEMA}\n`,
    )

  it.skipIf(!present)(
    'is current: `codegen --check` passes',
    () => {
      const result = spawnSync(process.execPath, ['codegen/run.ts', '--check'], {
        cwd: root,
        encoding: 'utf8',
      })
      expect(
        result.stderr
          .split('\n')
          .filter(line => !line.startsWith('warning:'))
          .join('\n')
          .trim(),
      ).toBe('')
      expect(result.status).toBe(0)
    },
    60_000,
  )

  it.skipIf(!present)('covers each operation of the schema with an action or a skip entry', () => {
    const document = JSON.parse(readFileSync(SCHEMA, 'utf8')) as {
      paths: Record<string, Record<string, unknown>>
    }
    const ids: string[] = []
    for (const [path, item] of Object.entries(document.paths)) {
      for (const method of Object.keys(item)) {
        if (['get', 'post', 'put', 'patch', 'delete'].includes(method))
          ids.push(`${method.toUpperCase()} ${path}`)
      }
    }
    expect(ids).toHaveLength(1294)
    const covered = new Set(github.actions.map(item => item.operation))
    const reasons = github.skipped ?? {}
    expect(ids.filter(id => !covered.has(id) && !(id in reasons))).toEqual([])
    expect(Object.keys(reasons).filter(id => !ids.includes(id) || covered.has(id))).toEqual([])
    expect(Object.keys(skipped).filter(id => !(id in reasons))).toEqual([])
  })
})

describe('reviewed actions: against the fake service', () => {
  const start = (routes: Parameters<typeof harness>[1] & object) =>
    harness(github, { connection: { kind: 'user', account: 'octocat' }, ...routes })

  it('posts a comment after the policy lets a public write run', async () => {
    const asks = await start({ policy: askFor(['public']) })
    const pending = await asks.runResult('github.issues.createComment', {
      owner: 'octocat',
      repo: 'Hello-World',
      issue_number: 1347,
      body: 'Me too',
    })
    expect(pending).toMatchObject({ status: 'pending', approval: { risk: 'public' } })
    expect(asks.service.requests).toHaveLength(0)

    const h = await start({
      routes: service =>
        service.on(
          'POST',
          '/repos/{owner}/{repo}/issues/{issue_number}/comments',
          fixtures['api/issue-comments.get'],
        ),
    })
    const output = await h.run('github.issues.createComment', {
      owner: 'octocat',
      repo: 'Hello-World',
      issue_number: 1347,
      body: 'Me too',
    })
    expect(output).toMatchObject({ id: 1, body: 'Me too' })
    const [sent] = h.service.requests
    expect(sent?.url.pathname).toBe('/repos/octocat/Hello-World/issues/1347/comments')
    expect(sent?.body).toEqual({ body: 'Me too' })
    expect(sent?.headers.get('accept')).toBe('application/vnd.github+json')
    h.verify()
  })

  it('validates the input of a reviewed action', async () => {
    const h = await start({})
    await expect(
      h.run('github.issues.create', { owner: 'octocat', repo: 'Hello-World' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(
      h.run('github.issues.get', { owner: 'octocat', repo: '..', issue_number: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('creates, updates and reads an issue', async () => {
    const issue = body('api/issues.get')
    const h = await start({
      routes: service =>
        service
          .on('POST', '/repos/{owner}/{repo}/issues', issue)
          .on('PATCH', '/repos/{owner}/{repo}/issues/{issue_number}', request => ({
            ...issue,
            ...(request.body as object),
          }))
          .on('GET', '/repos/{owner}/{repo}/issues/{issue_number}', issue),
    })
    await h.run('github.issues.create', {
      owner: 'octocat',
      repo: 'Hello-World',
      title: 'Found a bug',
      labels: ['bug'],
    })
    expect(h.service.requests[0]?.body).toEqual({ title: 'Found a bug', labels: ['bug'] })
    const closed = await h.run('github.issues.update', {
      owner: 'octocat',
      repo: 'Hello-World',
      issue_number: 1347,
      state: 'closed',
      state_reason: 'completed',
    })
    expect(closed).toMatchObject({ state: 'closed' })
    expect(h.service.requests[1]).toMatchObject({
      method: 'PATCH',
      body: { state: 'closed', state_reason: 'completed' },
    })
    expect(
      await h.run('github.issues.get', {
        owner: 'octocat',
        repo: 'Hello-World',
        issue_number: 1347,
      }),
    ).toMatchObject({ number: 1347 })
  })

  it('lists and searches with query parameters, and pages', async () => {
    const [example] = body<Record<string, unknown>[]>('api/issues.list')
    const items = Array.from({ length: 5 }, (_, index) => ({ ...example, number: index + 1 }))
    const h = await start({
      routes: service =>
        service
          .on('GET', '/repos/{owner}/{repo}/issues', linkHeaderPages(items))
          .on('GET', '/search/issues', {
            total_count: 1,
            incomplete_results: false,
            items: [example],
          }),
    })
    const pages: unknown[][] = []
    const list = action('github.issues.listForRepo') as unknown as Parameters<typeof paginate>[0]
    for await (const page of paginate(list, h.context(), {
      owner: 'octocat',
      repo: 'Hello-World',
      state: 'all',
      per_page: 2,
    })) {
      pages.push(page as unknown[])
    }
    expect(pages.map(page => page.length)).toEqual([2, 2, 1])
    expect(h.service.requests[0]?.url.search).toBe('?state=all&per_page=2&page=1')
    const found = await h.run('github.search.issuesAndPullRequests', {
      q: 'repo:octocat/Hello-World is:pr is:open',
    })
    expect(found).toMatchObject({ total_count: 1 })
    expect(h.service.requests.at(-1)?.query.get('q')).toBe('repo:octocat/Hello-World is:pr is:open')
  })

  it('merges a pull request as a destructive write, and reviews as a public one', async () => {
    const h = await start({
      routes: service =>
        service
          .on('PUT', '/repos/{owner}/{repo}/pulls/{pull_number}/merge', {
            sha: '6dcb09b5b57875f334f61aebed695e2e4193db5e',
            merged: true,
            message: 'Pull Request successfully merged',
          })
          .on(
            'POST',
            '/repos/{owner}/{repo}/pulls/{pull_number}/reviews',
            fixtures['api/reviews.get'],
          ),
    })
    expect(action('github.pulls.merge').risk).toBe('destructive')
    await h.run('github.pulls.merge', {
      owner: 'octocat',
      repo: 'Hello-World',
      pull_number: 12,
      merge_method: 'squash',
    })
    expect(h.service.requests[0]).toMatchObject({ method: 'PUT', body: { merge_method: 'squash' } })
    await h.run('github.pulls.createReview', {
      owner: 'octocat',
      repo: 'Hello-World',
      pull_number: 12,
      event: 'APPROVE',
    })
    expect(h.service.requests[1]?.body).toEqual({ event: 'APPROVE' })
  })

  it('keeps an action that is not enabled for GitHub Apps from an install connection', async () => {
    const h = await harness(github, { connection: { kind: 'install', account: '1' } })
    await expect(h.run('github.users.getAuthenticated', {})).rejects.toMatchObject({
      code: 'NO_CONNECTION',
    })
  })
})
