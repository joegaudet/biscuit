// createHandler: one Fetch handler for the API, the OAuth flow and the webhooks.
import type { Biscuit } from '@biscuit-ts/core'
import { createHandler } from '@biscuit-ts/server'
import { isAdmin, userOfSession } from '../host-app.ts'

export function webHandler(biscuit: Biscuit) {
  return createHandler(biscuit, {
    // The public URL of your app, with no base path. It makes the OAuth and webhook URLs.
    publicUrl: 'https://app.example.com',
    basePath: '/biscuit', // the default

    // Who the caller is. `null`, or a caller with no tenant, gives a 401.
    authenticate: async request => {
      const user = await userOfSession(request)
      return user ? { tenant: user.orgId, userId: user.id } : null
    },

    // With no hook, approve and reject answer 403.
    canApprove: (caller, approval) => isAdmin(caller) && approval.caller.userId !== caller.userId,
    // With no hook: a user can manage their own `user` connection, and nobody an install.
    canManageConnections: (caller, _connector, kind) => kind === 'user' || isAdmin(caller),

    // Signs the cookie that holds the OAuth state. 16 characters or more.
    sessionSecret: process.env.BISCUIT_SESSION_SECRET!,
    afterConnect: '/settings/connections',

    // Other origins that can call the API from a browser. The origin of publicUrl is allowed.
    cors: { origins: ['https://admin.example.com'], credentials: true },

    // Serves MCP at /biscuit/mcp, with the same `authenticate`.
    mcp: { actions: ['github.issues.*'], name: 'acme-app' },

    // Each error that is a fault of the server. Do not log `cause` or `details` unchecked.
    onError: (error, { route }) => console.error('biscuit', route, String(error)),
  })
}
