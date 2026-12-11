import { defineConfig } from '@biscuit-ts/codegen'
import type { Risk } from '@biscuit-ts/core'

// The codegen config of the Benchdog connector. `pnpm --filter @biscuit-ts/benchdog run codegen`
// reads `../schema/openapi.yaml` (a copy of `spec/openapi.yaml` of Benchdog) and writes `../src/.generated`.
// The reviewed titles and descriptions are in `src/overrides.ts`.

/** operationId → action name. An id with no entry keeps the default name. */
const NAMES: Readonly<Record<string, string>> = {
  getCapabilities: 'meta.capabilities',
  getMe: 'meta.me',
  getReferences: 'meta.codeReferences',
  listEnvironments: 'environments.list',
  getFlagSet: 'flags.list',
  getFlag: 'flags.get',
  putFlag: 'flags.put',
  deleteFlag: 'flags.delete',
  killFlag: 'flags.kill',
  promoteFlag: 'flags.promote',
  checkFlag: 'flags.check',
  getUsage: 'flags.usage',
  recordMetrics: 'metrics.record',
  listGuards: 'guards.list',
  putGuard: 'guards.put',
  deleteGuard: 'guards.delete',
  putSegment: 'segments.put',
  deleteSegment: 'segments.delete',
  listAudit: 'audit.list',
  exportAudit: 'audit.export',
  verifyAudit: 'audit.verify',
  listApprovals: 'approvals.list',
  decideApproval: 'approvals.decide',
  getAudience: 'audience.get',
  findActors: 'audience.findActors',
  getClientPayload: 'client.payload',
  listAuthzRoles: 'authz.listRoles',
  putAuthzRole: 'authz.putRole',
  deleteAuthzRole: 'authz.deleteRole',
  listAuthzGrants: 'authz.listGrants',
  addAuthzGrant: 'authz.addGrant',
  revokeAuthzGrant: 'authz.revokeGrant',
  authzEffective: 'authz.effective',
  authzExplain: 'authz.explain',
  authzAudit: 'authz.audit',
  listAuthzApprovals: 'authz.listApprovals',
  decideAuthzApproval: 'authz.decideApproval',
  authzMe: 'authz.me',
  listAuthzUsers: 'authz.listUsers',
  inviteAuthzUser: 'authz.inviteUser',
  getAuthzUser: 'authz.getUser',
  removeAuthzUser: 'authz.removeUser',
  blockAuthzUser: 'authz.blockUser',
  setAuthzUserIdpRoles: 'authz.setUserIdpRoles',
}

/**
 * The risk rule of this connector, by operationId. Each other operation keeps the default:
 * GET is `read`, DELETE is `destructive`, each other write is `write`.
 *
 * `public`: the change reaches the end users of an environment, or another person gets a message.
 */
const RISKS: Readonly<Record<string, Risk>> = {
  putFlag: 'public',
  killFlag: 'public',
  promoteFlag: 'public',
  putSegment: 'public',
  putExperiment: 'public',
  inviteAuthzUser: 'public',
  // Erases the stored data of a person. A DELETE, so the default says the same.
  deleteSubject: 'destructive',
  // A POST that changes nothing: it explains one authz decision.
  authzExplain: 'read',
}

/** No action on purpose. `src/skipped.ts` gives the reason of each. */
const EXCLUDE = [
  'runSchedules',
  'runRollouts',
  'checkExperiments',
  'streamChanges',
  'recordConsent',
  'identify',
]

export default defineConfig({
  connector: 'benchdog',
  source: { path: '../schema/openapi.yaml' },
  out: '../src/.generated',
  openapi: {
    name: op => {
      const name = NAMES[op.operationId ?? '']
      return name ? `benchdog.${name}` : undefined
    },
    risk: op => RISKS[op.operationId ?? ''],
    exclude: EXCLUDE,
  },
  emit: { defs: 'shared', types: true },
})
