import { generateKeyPairSync } from 'node:crypto'
import { join } from 'node:path'
import { loadFixtures, type FakeService, type Fixture } from '@biscuit-ts/test-support'

/**
 * The fixtures of `tests/fixtures`. `codegen/fixtures.ts` writes them.
 * - `api/*`: response examples of the GitHub OpenAPI description (`schema-example`).
 * - `webhooks/*`: `ping` is a schema example. Each other event is hand-made: the schema has
 *   no example for it. See the `source` of each file.
 */
export const fixtures: Record<string, Fixture> = loadFixtures(join(import.meta.dirname, 'fixtures'))

/** A copy of the body of a fixture. */
export function body<T = Record<string, unknown>>(name: string): NoInfer<T> {
  const found = fixtures[name]
  if (!found) throw new Error(`No fixture "${name}".`)
  return structuredClone(found.body) as T
}

/** A new RSA key, made for the test run. It is not the key of any GitHub App. */
export function testKeyPair(): { privateKey: string; publicKey: string } {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    privateKey: pair.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
    publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }
}

/** The connection of a GitHub App install on the organization `github`. */
export const installConnection = {
  kind: 'install',
  account: '1',
  accountLabel: 'github',
  meta: { installationId: 1, login: 'github', targetType: 'Organization', authIndex: 1 },
} as const

export const userConnection = {
  kind: 'user',
  account: 'octocat',
  meta: { authIndex: 2 },
} as const

type Item = Record<string, unknown>

/** `count` copies of an item, each with its own values. Hand-made from a schema example. */
export function copies<T extends Item>(
  item: T,
  count: number,
  change: (index: number) => Item,
): T[] {
  return Array.from({ length: count }, (_, index) => ({ ...item, ...change(index) }))
}

/** Pages a list with `page` and `per_page`, as GitHub does. */
export function paged(items: readonly unknown[], wrap?: (page: unknown[]) => unknown) {
  return (request: { query: URLSearchParams }): unknown => {
    const size = Number(request.query.get('per_page') ?? 30)
    const page = Number(request.query.get('page') ?? 1)
    const slice = items.slice((page - 1) * size, page * size)
    return wrap ? wrap(slice) : slice
  }
}

/** The routes of one small GitHub: two repositories, with issues, pulls, comments, reviews. */
export function smallGithub(service: FakeService, options: { install?: boolean } = {}): void {
  const hello = body('api/repos.get')
  const spoon = { ...hello, id: 2, name: 'Spoon-Knife', full_name: 'octocat/Spoon-Knife' }
  const repos = [hello, spoon]
  if (options.install === false) service.on('GET', '/user/repos', paged(repos))
  else {
    service.on(
      'GET',
      '/installation/repositories',
      paged(repos, page => ({ total_count: repos.length, repositories: page })),
    )
  }
  service.on('GET', '/repos/{owner}/{repo}', request =>
    // GitHub ignores case in the names of a URL.
    repos.find(
      repo => String(repo['name']).toLowerCase() === request.params['repo']?.toLowerCase(),
    ),
  )
  const only =
    (answer: unknown) =>
    (request: { params: Readonly<Record<string, string>> }): unknown =>
      request.params['repo']?.toLowerCase() === 'hello-world' ? answer : []
  // The issue example of the schema has a `pull_request` key. A copy without it is an issue.
  const [example] = body<Item[]>('api/issues.list')
  const { pull_request: _pull, ...plain } = example!
  service.on(
    'GET',
    '/repos/{owner}/{repo}/issues',
    only([
      { ...plain, number: 1, html_url: 'https://github.com/octocat/Hello-World/issues/1' },
      example,
    ]),
  )
  service.on('GET', '/repos/{owner}/{repo}/issues/{number}', {
    ...plain,
    number: 1,
    html_url: 'https://github.com/octocat/Hello-World/issues/1',
  })
  service.on('GET', '/repos/{owner}/{repo}/pulls', only(fixtures['api/pulls.list']!.body))
  service.on('GET', '/repos/{owner}/{repo}/pulls/{number}', fixtures['api/pulls.get'])
  service.on(
    'GET',
    '/repos/{owner}/{repo}/issues/comments',
    only(fixtures['api/issue-comments.list']!.body),
  )
  service.on(
    'GET',
    '/repos/{owner}/{repo}/issues/comments/{id}',
    fixtures['api/issue-comments.get'],
  )
  service.on(
    'GET',
    '/repos/{owner}/{repo}/pulls/comments',
    only(fixtures['api/review-comments.list']!.body),
  )
  service.on(
    'GET',
    '/repos/{owner}/{repo}/pulls/comments/{id}',
    fixtures['api/review-comments.get'],
  )
  service.on('GET', '/repos/{owner}/{repo}/pulls/{number}/reviews', fixtures['api/reviews.list'])
  service.on(
    'GET',
    '/repos/{owner}/{repo}/pulls/{number}/reviews/{id}',
    fixtures['api/reviews.get'],
  )
  service.on('GET', '/user', fixtures['api/user.get'])
  service.on('GET', '/users/{login}', fixtures['api/users.get'])
  service.on('GET', '/user/orgs', fixtures['api/user.orgs'])
  const [member] = body<Item[]>('api/orgs.members')
  service.on(
    'GET',
    '/orgs/{org}/members',
    paged(
      copies(member!, 101, index => ({
        login: index === 0 ? 'octocat' : `member-${index}`,
        id: index + 1,
      })),
    ),
  )
}
