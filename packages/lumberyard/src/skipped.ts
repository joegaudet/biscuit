// What Lumberyard has and this connector does not do, with the reason. The file and line
// numbers are of Lumberyard at commit 1528a08.
//
// A REST key is `METHOD /path`. A `dovetail:` key is a pseudo-operation: a Dovetail `write` of a
// `StoreOp` over the WebSocket, which has no HTTP route.

const TOKEN =
  'An agent API token only reads. `Auth.agent` is called only in `reader()` (server/src/app.ts:566-583), which guards GET /api/threads, GET /api/documents and GET /api/documents/:id'
const DOVETAIL =
  'A Dovetail `write` over `/dovetail/ws`. The socket needs a short-lived token of `GET /api/token`, which needs a browser session (server/src/app.ts:413-415). An agent API token "never gives a write, and never a Dovetail connection" (server/src/api-tokens.ts:3-4)'

export const skipped: Readonly<Record<string, string>> = {
  // In `contract/openapi.json`.
  'GET /api/me': `Needs a browser session: it answers 401 to an agent API token (server/src/app.ts:405-407). ${TOKEN}.`,
  'POST /api/documents/{id}/publish': `Needs the session of an editor: \`auth.user(c)\`, then \`isEditor\` (server/src/app.ts:684-690). ${TOKEN}.`,

  // In the route table of `server/src/app.ts` only.
  'GET /api/token':
    'Needs a browser session (server/src/app.ts:413-415). It gives the token of the Dovetail client.',
  'GET /api/pages/{pageId}':
    'Returns the HTML of a page, not JSON. The pages are also on the public static site. Use `lumberyard.index.get` for the list of pages.',
  'GET /api/files/{pageId}/{path}':
    'Returns one file of a page (an image, a style sheet). It is not for an agent.',
  'GET /api/flags':
    'The feature flags of the Lumberyard app for the current user. It is not data of the knowledge base.',
  'GET /api/storage': 'Needs the session of an owner (`owner()`, server/src/app.ts:737-748).',
  'PATCH /api/storage':
    'Needs the session of an owner (server/src/app.ts:712-716). It changes where the tenant keeps its records.',
  'PUT /api/storage/database':
    'Needs the session of an owner (server/src/app.ts:760-761). It links a team database.',
  'GET /api/cron/{job}': 'Needs `CRON_SECRET` (server/src/app.ts:454-456). It is not for agents.',
  'POST /api/load/{action}':
    'Needs `KB_LOAD_SECRET` (server/src/app.ts:469-471). It seeds the load test.',
  'POST /api/github/webhook': 'The webhook of the Lumberyard GitHub App. GitHub calls it.',

  // The writes of the app. Each is a Dovetail `write` (CONTRACT.md, "Records").
  'dovetail:comment-thread.create': `${DOVETAIL}.`,
  'dovetail:comment-thread.resolve': `${DOVETAIL}.`,
  'dovetail:comment-thread.reopen': `${DOVETAIL}.`,
  'dovetail:comment.create': `${DOVETAIL}.`,
  'dovetail:comment.edit': `${DOVETAIL}.`,
  'dovetail:comment.delete': `${DOVETAIL}.`,
  'dovetail:document.create': `${DOVETAIL}.`,
  'dovetail:document.update': `${DOVETAIL}.`,
  'dovetail:document.body': `The text of a note is the Yjs document \`body\` of the room \`doc:<id>\`. ${DOVETAIL}. So the connector cannot read or write the text of a note.`,
  'dovetail:comment-event.create': `${DOVETAIL}.`,
}
