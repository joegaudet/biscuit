// The routes of the Benchdog admin API that have no action on purpose, with the reason.
// The key is `METHOD /path`, as the OpenAPI document or the route table writes the path.

const CRON =
  'A cron route. It needs the cron secret of the host (`Authorization: Bearer <cronSecret>`), not a user token. It is not for agents'
const UNDOCUMENTED = 'not in the OpenAPI document'

export const skipped: Readonly<Record<string, string>> = {
  // In `spec/openapi.yaml`.
  'POST /cron/schedules': `${CRON}.`,
  'POST /cron/rollouts': `${CRON}.`,
  'POST /observe/experiments/check': `${CRON}.`,
  'GET /stream':
    'A server-sent event stream that does not end. An action returns one value. Poll `benchdog.audit.list`, or use the audit webhook.',
  'POST /observe/consent':
    'A browser SDK route. The subject is the actor of the browser request. A server connector would record a choice for its own user.',
  'POST /observe/identify':
    'A browser SDK route. It links an anonymous id to the actor of the browser request. A server connector would link its own user.',

  // In the route table of `packages/admin-api/src/index.ts` only.
  'PUT /observe/alerts/channels/{id}': `${UNDOCUMENTED}. The response holds the signing secret of a webhook channel, which must not go into a tool result.`,
  'POST /observe/alerts/test': `${UNDOCUMENTED}. It sends a test alert to a Slack, email or webhook target.`,
  'POST /observe/alerts/check': `${UNDOCUMENTED}. ${CRON}.`,
  'PUT /observe/releases/{release}/sourcemaps': `${UNDOCUMENTED}. It uploads the text of a source map file. A build step does this, not an agent.`,
  'GET /observe/replays/{replayId}': `${UNDOCUMENTED}. The response holds each event of a session replay, up to 20 MB.`,
}
