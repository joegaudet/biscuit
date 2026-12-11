import { defineConnector, type Connector, type Reference } from '@biscuit-ts/core'
import { actions } from './actions.js'
import { auth, authorize, BASE_URL } from './auth.js'
import { classify, rateLimit } from './rate-limit.js'
import { types } from './records.js'
import { issueKeyReference, issueUrlReference } from './references.js'
import { skipped } from './skipped.js'
import { sync } from './sync.js'
import { webhooks } from './webhooks.js'

export interface LinearOptions {
  /**
   * The keys of the teams of the connected workspaces, for example `['ENG', 'OPS']`.
   * With them, a bare key such as `ENG-42` in the text of any record links to the issue.
   * With none, only issue URLs link.
   */
  readonly teamKeys?: readonly string[]
}

/** Makes the Linear connector. Use it in place of `linear` to name the team keys. */
export function createLinear(options: LinearOptions = {}): Connector {
  const references: Reference[] = [issueUrlReference]
  if (options.teamKeys && options.teamKeys.length > 0) {
    references.push(issueKeyReference(options.teamKeys))
  }
  return defineConnector({
    id: 'linear',
    name: 'Linear',
    description: 'Issues, comments, projects, cycles and teams of Linear.',
    baseUrl: BASE_URL,
    auth,
    authorize,
    actions,
    types,
    webhooks,
    sync,
    references,
    rateLimit,
    classify,
    skipped,
  })
}

/** The Linear connector. It links issue URLs. For bare keys, see `createLinear`. */
export const linear: Connector = createLinear()

export { actions, manifest, reviewed, SECRET_FIELDS } from './actions.js'
export { auth, authorize, authorizationValue, AUTH_INDEX, BASE_URL, GRAPHQL_URL } from './auth.js'
export { DOCUMENTS } from './documents.js'
export { overrides, riskOf, type Override } from './overrides.js'
export { classify, rateLimit } from './rate-limit.js'
export {
  commentRecord,
  cycleRecord,
  issueChanges,
  issueRecord,
  issueState,
  labelRecord,
  projectRecord,
  projectScope,
  projectState,
  teamRecord,
  toComment,
  toCycle,
  toIssue,
  toLabel,
  toProject,
  toTeam,
  toUser,
  toWorkflowState,
  types,
  userRecord,
  workflowStateRecord,
  WORKSPACE_SCOPE,
  type LinearComment,
  type LinearCycle,
  type LinearIssue,
  type LinearLabel,
  type LinearLabelRef,
  type LinearProject,
  type LinearStateRef,
  type LinearTeam,
  type LinearTeamRef,
  type LinearType,
  type LinearUser,
  type LinearUserRef,
  type LinearWorkflowState,
} from './records.js'
export { issueKeyReference, issueUrlReference } from './references.js'
export { skipped } from './skipped.js'
export {
  DEFAULT_BACKFILL_DAYS,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  sync,
  type LinearSettings,
} from './sync.js'
export { UNVERIFIED } from './unverified.js'
export {
  SIGNATURE_HEADER,
  SIGNING_SECRET,
  signature,
  TIMESTAMP_TOLERANCE_MS,
  WEBHOOK_TYPES,
  webhookChanges,
  webhooks,
} from './webhooks.js'
export type { ActionMap } from './.generated/types.js'
