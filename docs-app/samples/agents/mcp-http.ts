// MCP over Streamable HTTP: one Fetch handler, with no session.
import type { Biscuit } from '@biscuit-ts/core'
import { createMcpHandler } from '@biscuit-ts/mcp'
import { userOfSession } from '../host-app.ts'

export function mcp(biscuit: Biscuit): (request: Request) => Promise<Response> {
  return createMcpHandler(biscuit, {
    // Runs for each request. `null` gives a 401 with `WWW-Authenticate`.
    authenticate: async request => {
      const user = await userOfSession(request)
      return user ? { tenant: user.orgId, userId: user.id, agent: 'mcp' } : null
    },
    // The options of createTools, without `caller`.
    actions: ['github.issues.*'],
    name: 'acme-app',
  })
}

// Mount it yourself, and check the `Origin` header when a browser can reach it:
//   app.all('/mcp', c => handleMcpRequest(c.req.raw))        (Hono)
//   export default { fetch: handleMcpRequest }               (a function)
// Or let the web process mount it at <basePath>/mcp: createHandler(biscuit, { mcp: true }).
