// The typed client. It has no dependency and no Node API: it runs in a browser.
import { BiscuitApiError, createClient } from '@biscuit-ts/server/client'

const client = createClient({
  baseUrl: 'https://app.example.com/biscuit', // with the base path
  credentials: 'include', // for a session cookie on another origin
})

export async function example() {
  const result = await client.actions.run('github.issues.create', {
    owner: 'acme',
    repo: 'app',
    title: 'Bug',
  })
  if (result.status === 'pending') return `Waits for approval ${result.approval.id}`

  const page = await client.query({ type: 'work-item', shared: true, where: { state: 'open' } })
  const first = page.records[0]
  const links = first ? await client.records.links(first) : []

  try {
    await client.approvals.approve('an-approval-id')
  } catch (error) {
    // Each answer that is not 2xx throws, with `status`, `code` and the RFC 9457 `problem`.
    if (error instanceof BiscuitApiError && error.code === 'FORBIDDEN') return 'No access'
    throw error
  }
  return { output: result.output, links }
}
