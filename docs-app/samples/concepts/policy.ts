// The three policy hooks. Each one is a function of your app.
import type { Policy } from '@biscuit-ts/core'
import { isAdmin, reposOf, slackChannelsOf } from '../host-app.ts'

export const policy: Policy = {
  // Before each action with a risk other than `read`: run, ask a person, or refuse.
  approveWrite: ({ action, input, caller, connection }) => {
    if (action.risk === 'destructive') {
      return { decision: 'refuse', reason: 'This app lets no agent delete.' }
    }
    if (action.risk === 'public') return { decision: 'ask', reason: 'Other people see this.' }
    // `input` is the checked input. `connection` is the grant that the action runs as.
    if (action.name === 'github.graphql.mutate') {
      return { decision: 'ask', reason: `A mutation as ${connection.accountLabel ?? 'GitHub'}.` }
    }
    return caller.agent && input === undefined ? { decision: 'ask' } : { decision: 'run' }
  },

  // Before each query of the mirror: what this caller can see. `'refuse'` refuses.
  filterQuery: async (_query, caller) => {
    if (!caller.userId) return 'refuse'
    return {
      scopes: {
        // The scope of a GitHub record is its repository.
        github: isAdmin(caller) ? 'all' : await reposOf(caller),
        // The scope of a Slack record is its channel. A private channel stays hidden.
        slack: await slackChannelsOf(caller),
        // A connector with no entry here is hidden.
      },
    }
  },

  // Which connection an action uses, when the call names none.
  pickConnection: (connections, _action, caller) =>
    connections.find(connection => connection.userId === caller.userId) ??
    connections.find(connection => connection.kind === 'install'),
}
