// createTools: the seven default tools, and one tool for each action that you name.
import type { Biscuit, Caller } from '@biscuit-ts/core'
import { createTools } from '@biscuit-ts/tools'

export async function example(biscuit: Biscuit, caller: Caller) {
  const tools = createTools(biscuit, {
    caller, // required: who the agent acts for
    // Exact names or globs. Each match is one more tool: `github_issues_create`, …
    actions: ['github.issues.*', 'slack.chat.postMessage'],
  })

  const search = tools.find(tool => tool.name === 'biscuit_search')!
  const result = await search.execute({ text: 'retry webhook', limit: 5 })
  // `execute` never throws. `status` is 'done', 'pending' or 'error'.
  if (result.status === 'pending') return `Waits for approval ${result.approvalId}`
  return result.text // JSON text for the model, marked as untrusted content
}
