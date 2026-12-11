// @biscuit-ts/ember: the `biscuit` service, the reactive resources and the components.
export { default as BiscuitService } from './services/biscuit.ts'
export type { ConfigureOptions, LiveAdapter, LiveTarget, LiveUpsert } from './services/biscuit.ts'

export {
  actions,
  approvals,
  biscuitOf,
  connections,
  connectors,
  links,
  query,
  record,
  ActionsResource,
  ApprovalsResource,
  ConnectionsResource,
  ConnectorsResource,
  LinksResource,
  QueryResource,
  RecordResource,
} from './resources.ts'
export type { ApprovalsFilter, LiveOptions } from './resources.ts'

export {
  STATUS_HINTS,
  STATUS_LABELS,
  backfillSummary,
  connectReturn,
  fieldsOf,
  kindLabel,
  lifecycleSteps,
  parseSyncIssue,
  riskInfo,
  safeUrl,
  statusLabel,
  syncRow,
  waitText,
} from './format.ts'
export type {
  BackfillSummary,
  ConnectReturn,
  Field,
  LifecycleStep,
  RiskInfo,
  SyncIssue,
  SyncRow,
} from './format.ts'

export { BiscuitConnect } from './components/connect.gts'
export type { BiscuitConnectSignature } from './components/connect.gts'
export { BiscuitSyncStatus } from './components/sync-status.gts'
export type { BiscuitSyncStatusSignature } from './components/sync-status.gts'
export { BiscuitApprovalCard } from './components/approval-card.gts'
export type { BiscuitApprovalCardSignature } from './components/approval-card.gts'
export { BiscuitApprovals } from './components/approvals.gts'
export type { BiscuitApprovalsSignature } from './components/approvals.gts'
export { BiscuitFields } from './components/fields.gts'
export {
  BiscuitEvent,
  BiscuitExternalLink,
  BiscuitMessage,
  BiscuitPerson,
  BiscuitRecord,
  BiscuitRepo,
  BiscuitThread,
  BiscuitWorkItem,
} from './components/records.gts'
export type { BiscuitRecordSignature } from './components/records.gts'

// The types of the API, so a host app needs one import.
export { BiscuitApiError, createClient } from '@biscuit-ts/server/client'
export type {
  BiscuitClient,
  ConnectionDetail,
  ConnectorAuthSummary,
  ConnectorSummary,
  RunResponse,
  SyncStatus,
} from '@biscuit-ts/server/client'
