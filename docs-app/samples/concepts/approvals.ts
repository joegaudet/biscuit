// A write that the policy holds for a person, and the decision of that person.
import type { Biscuit, Caller } from '@biscuit-ts/core'

export async function postAndApprove(biscuit: Biscuit, agent: Caller, admin: Caller) {
  const result = await biscuit.run(
    'slack.chat.postMessage',
    { channel: 'C0123456789', text: 'Shipped.' },
    agent,
  )
  // `pending`: nothing ran. The approval holds the action, the input and the connection.
  if (result.status !== 'pending') return result.output

  // Later, in a request of a person. YOUR app checks that this person can approve.
  const pending = await biscuit.approvals.list(admin, { state: 'pending' })
  const approval = pending.find(item => item.id === result.approval.id)
  if (!approval) throw new Error('The approval is gone')

  // `approve` runs the stored action one time, with the stored input.
  const done = await biscuit.approvals.approve(approval.id, admin)
  if (done.state === 'failed') throw new Error(done.error)
  return done.result
}
