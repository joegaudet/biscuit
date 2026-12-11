// Links: mentions come from URLs in the text. People come from rules that you declare.
import {
  createBiscuit,
  emailRule,
  memoryStore,
  type Caller,
  type PersonRule,
} from '@biscuit-ts/core'
import { github } from '@biscuit-ts/github'
import { slack } from '@biscuit-ts/slack'

// Two people with one key are one person. The key of `emailRule` is the email, in lower case.
const handleRule: PersonRule = { name: 'handle', key: person => person.handle?.toLowerCase() }

export const biscuit = createBiscuit({
  connectors: [github, slack],
  store: memoryStore(),
  secrets: async () => undefined,
  personRules: [emailRule, handleRule],
  mode: 'development',
})

export async function talkAbout(caller: Caller) {
  const pullRequest = { connector: 'github', type: 'pull_request', id: 'acme/app#42' }
  // Each link has `from`, `to`, `relation` ('mentions', 'same-person') and `source`.
  const links = await biscuit.links(pullRequest, caller)
  // The records with a link to or from the pull request, in each service.
  const page = await biscuit.query({ linkedTo: pullRequest, limit: 20 }, caller)
  return { links, records: page.records }
}
