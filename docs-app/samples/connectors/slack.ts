// The Slack connector with scope lists of your own.
import { createSlack, EVENT_SUBSCRIPTIONS } from '@biscuit-ts/slack'

// Add each scope to the Slack app first. `admin: true` adds the admin API (314 actions).
export const slack = createSlack({
  botScopes: ['channels:read', 'channels:history', 'users:read', 'chat:write'],
  userScopes: ['search:read'],
})

// The bot events that the Slack app must subscribe to.
export const events: readonly string[] = EVENT_SUBSCRIPTIONS
