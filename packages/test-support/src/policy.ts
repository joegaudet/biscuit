// Policies for tests. A real host app writes its own.
import type { Policy, Risk, WriteDecision, WriteRequest } from '@biscuit-ts/core'

/** Runs each write. Shows each record of the tenant. */
export function allowAll(): Policy {
  return { approveWrite: () => ({ decision: 'run' }), filterQuery: () => ({}) }
}

/** Asks a person for the given risks (default `destructive` and `public`). Runs the rest. */
export function askFor(risks: readonly Risk[] = ['destructive', 'public']): Policy {
  return {
    approveWrite: ({ action }) =>
      risks.includes(action.risk)
        ? { decision: 'ask', reason: `A ${action.risk} action needs a person.` }
        : { decision: 'run' },
    filterQuery: () => ({}),
  }
}

/** Refuses each write and each query. */
export function refuseAll(reason = 'The test policy refuses everything.'): Policy {
  return { approveWrite: () => ({ decision: 'refuse', reason }), filterQuery: () => 'refuse' }
}

export interface ScriptedPolicy extends Policy {
  /** Each write request that the policy got. */
  readonly requests: WriteRequest[]
}

/**
 * Answers the writes with the given decisions, in order. When the list is used up, each
 * further write is refused. Shows each record of the tenant.
 */
export function scriptedPolicy(decisions: readonly WriteDecision[]): ScriptedPolicy {
  const requests: WriteRequest[] = []
  let index = 0
  return {
    requests,
    approveWrite(request) {
      requests.push(request)
      const decision = decisions[index]
      index += 1
      return decision ?? { decision: 'refuse', reason: 'The scripted policy has no decision left.' }
    },
    filterQuery: () => ({}),
  }
}
