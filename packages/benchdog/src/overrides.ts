// The reviewed overrides of the generated actions. A person read each entry against the
// route table of the Benchdog admin API (`packages/admin-api/src/index.ts`).
//
// `review` applies them after codegen. An action with an entry gets `generated: false`.
// An action with no entry keeps `generated: true`. When the schema gives it only a summary,
// `review` adds the route to the description, so an agent does not read the same text twice.
import type { OperationManifest, Pagination, RestOperation } from '@biscuit-ts/core'

export interface Override {
  readonly title?: string
  readonly description: string
  readonly pagination?: Pagination
}

const REASON = 'Give a `reason`: Benchdog writes it to the audit log.'
const PROTECTED =
  'In a protected environment Benchdog does not apply the change. It answers with its own ' +
  'approval request (`applied: false`, `benchdogApproval`). A second person must approve it in Benchdog.'
const IF_MATCH =
  'Pass `ifMatch` with the `etag` of a read. Benchdog then refuses the write (412) when the flag set changed.'

export const OVERRIDES: Readonly<Record<string, Override>> = {
  'benchdog.meta.me': {
    title: 'Get the current user',
    description:
      'Reads the Benchdog user of this connection and its role (viewer, editor, approver, admin) in each environment.',
  },
  'benchdog.meta.capabilities': {
    title: 'Get the capabilities',
    description:
      'Reads what the Benchdog backend supports: segments, schedules, approvals, the audience routes and the Observe routes.',
  },
  'benchdog.meta.codeReferences': {
    title: 'Get the code references',
    description:
      'Reads the places in the source code that name each flag key. A host with no references answers 404.',
  },
  'benchdog.environments.list': {
    title: 'List the environments',
    description:
      'Lists the environments in promotion order. Each has `protected` (a change needs an approval) and `promotesTo`.',
  },
  'benchdog.flags.list': {
    title: 'List the flags of an environment',
    description:
      'Reads the flag set of one environment: each flag and each segment. Returns `{ etag, flagSet }`. ' +
      'Use the `etag` as `ifMatch` of a later write.',
  },
  'benchdog.flags.get': {
    title: 'Get a flag',
    description:
      'Reads one flag of one environment by its key. Returns `{ etag, flag }`. Use the `etag` as `ifMatch` of a later write.',
  },
  'benchdog.flags.put': {
    title: 'Create or replace a flag',
    description: `Creates a flag, or replaces the whole flag, in one environment. End users of that environment see the change. ${REASON} ${IF_MATCH} ${PROTECTED}`,
  },
  'benchdog.flags.delete': {
    title: 'Delete a flag',
    description: `Deletes a flag from one environment. Code that reads the flag then gets its default. ${REASON} ${IF_MATCH} ${PROTECTED}`,
  },
  'benchdog.flags.kill': {
    title: 'Turn a flag off (kill switch)',
    description:
      `Turns a flag off in one environment, or in each environment with \`allEnvironments\`. End users see the change at once. ` +
      `The kill switch never waits for a Benchdog approval, also in a protected environment. ${REASON}`,
  },
  'benchdog.flags.promote': {
    title: 'Promote a flag to another environment',
    description: `Copies a flag from the environment \`env\` to the environment \`to\`. End users of \`to\` see the change. ${REASON} ${PROTECTED}`,
  },
  'benchdog.flags.check': {
    title: 'Check a flag for an actor',
    description:
      'Says if a flag is on for one actor id in one environment, and why. The actor has an id only, so the answer can differ from production.',
  },
  'benchdog.flags.usage': {
    title: 'Get the flag usage',
    description:
      'Reads when code last evaluated each flag of an environment, and which flags are stale.',
  },
  'benchdog.segments.put': {
    title: 'Create or replace a segment',
    description: `Creates or replaces a segment (a named expression) in one environment. Each flag that uses the segment changes for its end users. ${REASON} ${PROTECTED}`,
  },
  'benchdog.segments.delete': {
    title: 'Delete a segment',
    description: `Deletes a segment from one environment. Benchdog refuses (409) when a flag uses it. ${REASON} ${PROTECTED}`,
  },
  'benchdog.audit.list': {
    title: 'List the audit entries',
    description:
      'Lists the audit entries of one environment, newest first. Filter by `flag` or `actor`. ' +
      '`next` is the `before` value of the next page, or null on the last page.',
    pagination: { style: 'cursor', cursorParam: 'before', nextPath: 'next', itemsPath: 'entries' },
  },
  'benchdog.audit.export': {
    title: 'Export the audit log',
    description:
      'Reads the whole audit log of one environment, oldest first, as JSON or CSV. It can be large: prefer `benchdog.audit.list`.',
  },
  'benchdog.audit.verify': {
    title: 'Verify the audit hash chain',
    description:
      'Checks the hash chain of the audit log of one environment. Returns `valid`, or the first bad `seq` and the error.',
  },
  'benchdog.approvals.list': {
    title: 'List the open Benchdog approvals',
    description:
      'Lists the pending approval requests of one protected environment. These are approvals of Benchdog, not of Biscuit.',
  },
  'benchdog.approvals.decide': {
    title: 'Approve or reject a Benchdog approval',
    description:
      `Approves or rejects a pending Benchdog approval request. An approve applies the change to the environment. ` +
      `The person who made the request cannot decide it (403). ${REASON}`,
  },
  'benchdog.audience.get': {
    title: 'Get the audience',
    description:
      'Reads the groups and the actor types of an environment, and the flags that use each group.',
  },
  'benchdog.audience.findActors': {
    title: 'Find actors',
    description:
      'Looks up actors (for example users) by a text `q` or by exact `ids`. The host app supplies the lookup.',
  },
  'benchdog.guards.list': {
    title: 'List the rollout guards',
    description:
      'Lists the guards of the rollouts of one environment, each with its health now (ok, breach or waiting).',
  },
  'benchdog.guards.put': {
    title: 'Add or change a rollout guard',
    description:
      'Adds or changes a guard: a metric limit that halts or rolls back a rollout of a flag. Needs the editor role.',
  },
  'benchdog.guards.delete': {
    title: 'Delete a rollout guard',
    description:
      'Deletes a guard of one environment. The rollout of its flag then has no automatic halt for that metric.',
  },
  'benchdog.metrics.record': {
    title: 'Record flag metrics',
    description:
      'Records counters and timings for the variations of a flag. The guards of the rollouts read these samples.',
  },
  'benchdog.client.payload': {
    title: 'Get the client payload',
    description:
      'Reads the flag values that Benchdog gives the user of this connection. Only flags with the tag `client` are in it.',
  },
  'benchdog.observe.listExperiments': {
    title: 'List the experiments',
    description:
      'Lists the experiments of one environment, with the flag, the arms, the metrics and the status.',
  },
  'benchdog.observe.putExperiment': {
    title: 'Create or change an experiment',
    description:
      'Creates or changes an experiment on a flag. A start or a stop changes which variation the end users get. The body needs `environment`, `experiment` and `reason`.',
  },
  'benchdog.observe.getExperimentResults': {
    title: 'Get the results of an experiment',
    description:
      'Reads the results of one experiment: the units of each arm, the sample ratio check and each metric comparison.',
  },
  'benchdog.observe.deleteSubject': {
    title: 'Erase the data of a person',
    description:
      'Erases all that Observe keeps about one person (a GDPR erasure). It cannot be undone. Needs the admin role and a `reason`.',
  },
  'benchdog.authz.explain': {
    title: 'Explain an authz decision',
    description:
      'Decides if a subject can do an action on a resource, and returns the trace of the decision. It changes nothing.',
  },
  'benchdog.authz.inviteUser': {
    title: 'Invite a user',
    description:
      'Invites a person through the IdP directory of the host. The person gets an invitation. Needs a `reason`.',
  },
  'benchdog.authz.removeUser': {
    title: 'Remove a user',
    description:
      'Removes a user from the IdP directory of the host. The person loses access. Needs a `reason`.',
  },
}

function isRest(operation: OperationManifest): operation is RestOperation {
  return operation.kind === 'rest'
}

/** Applies the overrides. See the head of this file. */
export function review(operations: readonly OperationManifest[]): RestOperation[] {
  return operations.filter(isRest).map(operation => {
    const override = OVERRIDES[operation.name]
    if (override) {
      return {
        ...operation,
        title: override.title ?? operation.title,
        description: override.description,
        ...(override.pagination ? { pagination: override.pagination } : {}),
        generated: false,
      }
    }
    const summary = operation.title.trim()
    const text = operation.description.trim()
    const route = `Calls ${operation.method} ${operation.path} of the Benchdog admin API.`
    return {
      ...operation,
      description:
        text === '' || text === summary ? `${summary}. ${route}` : `${summary}. ${text} ${route}`,
    }
  })
}
