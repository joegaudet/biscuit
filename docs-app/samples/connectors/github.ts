// The GitHub connector with two action groups, not all 1,288 REST actions.
import { createBiscuit, type Policy, type SecretSource, type Store } from '@biscuit-ts/core'
import { githubConnector } from '@biscuit-ts/github/base'
import { actions as issues } from '@biscuit-ts/github/actions/issues'
import { actions as pulls } from '@biscuit-ts/github/actions/pulls'

// Auth, sync, webhooks and references are the same as in the full connector.
export const github = githubConnector({ actions: [...issues, ...pulls] })

export function runtime(store: Store, secrets: SecretSource, policy: Policy) {
  return createBiscuit({
    connectors: [github],
    store,
    secrets,
    policy,
    // `appSlug` makes the install URL. `backfillDays` bounds the first sync.
    settings: { github: { appSlug: 'my-app', backfillDays: 90 } },
  })
}
