import { reply } from '@biscuit-ts/test-support'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { github, operations } from '../src/index.js'
import {
  body,
  copies,
  fixtures,
  installConnection,
  paged,
  smallGithub,
  testKeyPair,
} from './helpers.js'

const webhookSecret = 'fake-webhook-secret'
const repo = body('api/repos.get')
// 101 repositories, so the list has two pages. The first two are the ones with routes.
const repos = [
  repo,
  { ...repo, id: 2, name: 'Spoon-Knife', full_name: 'octocat/Spoon-Knife' },
  ...copies(repo, 99, index => ({
    id: index + 10,
    name: `repo-${index}`,
    full_name: `octocat/repo-${index}`,
  })),
]

connectorConformance(github, {
  // With no connection (the auth checks), the suite cannot read the base URL of the connector.
  service: { baseUrl: 'https://api.github.com' },
  routes(service) {
    smallGithub(service)
    service
      .on(
        'GET',
        '/installation/repositories',
        paged(repos, page => ({ total_count: repos.length, repositories: page })),
      )
      .on('GET', '/user/installations', fixtures['api/user.installations'])
      .on('GET', '/app/installations/{id}', fixtures['api/app.installation'])
      .on('POST', '/app/installations/{id}/access_tokens', () =>
        reply(
          { ...body('api/app.installation-token'), expires_at: '2999-01-01T00:00:00Z' },
          { status: 201 },
        ),
      )
      .on(
        'GET',
        '/repos/{owner}/{repo}/issues/{issue_number}/comments',
        fixtures['api/issue-comments.list'],
      )
      .on(
        'POST',
        '/repos/{owner}/{repo}/issues/{issue_number}/comments',
        fixtures['api/issue-comments.get'],
      )
      .on('GET', '/rate_limit', fixtures['api/rate-limit'])
      .graphql('viewer', { login: 'octocat' })
  },
  secrets: { webhookSecret, appId: '12345', privateKey: testKeyPair().privateKey },
  // 0: the whole history. The examples of the schema are from 2011.
  settings: { appSlug: 'biscuit-test', backfillDays: 0 },
  connection: installConnection,
  // POSTs that change nothing: they render text, or read a list by a body.
  readExceptions: [
    'github.markdown.render',
    'github.markdown.renderRaw',
    'github.repos.generateReleaseNotes',
    'github.orgs.listAttestationsBulk',
    'github.users.listAttestationsBulk',
  ],
  schemaOperations: operations.flatMap(operation =>
    operation.operation ? [operation.operation] : [],
  ),
  // The install callback of GitHub: `installation_id`, and `code` from the suite.
  customAuth: { 1: { installation_id: '1', setup_action: 'install' } },
  actionSamples: {
    'github.issues.get': { owner: 'octocat', repo: 'Hello-World', issue_number: 1 },
    'github.issues.listComments': { owner: 'octocat', repo: 'Hello-World', issue_number: 1 },
    'github.issues.createComment': {
      owner: 'octocat',
      repo: 'Hello-World',
      issue_number: 1,
      body: 'Me too',
    },
    'github.rateLimit.get': {},
    'github.graphql.query': { query: '{ viewer { login } }' },
  },
  // 101 repositories with two phases each: more than the 200 pages of the default.
  sync: { comments: { maxPages: 500 }, issues: { maxPages: 500 }, reviews: { maxPages: 500 } },
  webhook: { scheme: 'github', secret: webhookSecret },
  webhookFixtures: Object.entries(fixtures)
    .filter(([key]) => key.startsWith('webhooks/'))
    .map(([, fixture]) => fixture),
  referenceSamples: [
    {
      text: 'See https://github.com/octocat/Hello-World/issues/1347',
      ref: { connector: 'github', type: 'issue', id: 'octocat/hello-world#1347' },
    },
    {
      text: 'https://github.com/octocat/Hello-World/pull/12#pullrequestreview-80',
      ref: {
        connector: 'github',
        type: 'pull_request_review',
        id: 'octocat/hello-world#12-pullrequestreview-80',
      },
    },
    { text: 'the bug #123 again', ref: null },
    { text: 'https://github.com/octocat/Hello-World/commit/6dcb09b', ref: null },
  ],
})
