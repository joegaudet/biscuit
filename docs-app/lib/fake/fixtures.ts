// The data of the fake GitHub and the fake Slack in the page.
//
// Each payload is HAND-MADE. A person wrote it for this guide. No payload is a recording of a
// service, and no payload proves a fact about a service. The field names follow the mapping
// functions of the two connectors (`pullRecord`, `messageRecord`).
import { fixture } from '@biscuit-ts/test-support'

const handMade = { kind: 'hand-made', note: 'Written for the Biscuit guide.' } as const

export const PR_URL = 'https://github.com/acme/app/pull/42'
export const CHANNEL = 'C0RELEASES'
export const WORKSPACE_URL = 'https://acme.slack.com/'

/** `GET /user` of the fake GitHub. The token spec reads `login` from it. */
export const githubUser = fixture(
  { login: 'ada', id: 1, type: 'User', html_url: 'https://github.com/ada' },
  handMade,
  { name: 'github/user' },
)

/** One pull request, in the shape of the GitHub REST API. */
export const pullRequest = fixture(
  {
    id: 4200,
    number: 42,
    state: 'open',
    draft: false,
    title: 'Retry the webhook after a 429',
    body: 'The worker now waits for `Retry-After` and sends the webhook again.',
    html_url: PR_URL,
    created_at: '2026-12-10T15:02:00Z',
    updated_at: '2026-12-11T09:30:00Z',
    user: { login: 'ada', id: 1, type: 'User' },
    base: { ref: 'main', repo: { name: 'app', full_name: 'acme/app' } },
    head: { ref: 'retry-webhook' },
  },
  handMade,
  { name: 'github/pull-request' },
)

/** `auth.test` of the fake Slack. The token spec reads the team and the workspace URL. */
export const slackAuthTest = fixture(
  {
    ok: true,
    url: WORKSPACE_URL,
    team: 'Acme',
    team_id: 'T0ACME',
    user: 'release-bot',
    user_id: 'U0BOT',
    bot_id: 'B0BOT',
  },
  handMade,
  { name: 'slack/auth.test' },
)

/** One Slack message. Its text holds the URL of the pull request. */
export const slackMessage = fixture(
  {
    type: 'message',
    user: 'U0GRACE',
    ts: '1797000000.000100',
    text: `Who can review ${PR_URL} today?`,
  },
  handMade,
  { name: 'slack/message' },
)
