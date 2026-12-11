// The web process: a Dovetail server that sends each change of the mirror to its room.
import type { Biscuit } from '@biscuit-ts/core'
import { authorizeRoom, liveMirror } from '@biscuit-ts/dovetail'
import { createDovetailServer, listen } from '@dovetail-ts/server'
import { userOfToken, type AppUser } from '../host-app.ts'

export async function startLive(biscuit: Biscuit) {
  const dovetail = createDovetailServer<AppUser>({
    authenticate: token => (token ? userOfToken(token) : null), // the session of your app
    authorize: authorizeRoom<AppUser>(biscuit, {
      // The tenant comes from the session. Never read it from the client.
      caller: user => ({ tenant: user.orgId, userId: user.id }),
    }),
  })
  await listen(dovetail, { port: 4100 })

  // The hook asks `policy.filterQuery` of the runtime before a tab joins a room.
  return liveMirror(biscuit, dovetail, {
    onError: (error, context) => console.error('live mirror', context.phase, error),
  })
}
