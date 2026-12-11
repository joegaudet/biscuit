// The shapes of the JSON answers. The handler and the client share them. Types only.
import type {
  ActionMeta,
  Approval,
  Connection,
  ConnectionKind,
  Link,
  RateLimit,
  SharedType,
  StoredRecord,
  SyncState,
} from '@biscuit-ts/core'

export interface ConnectorAuthSummary {
  /** The index in `connector.auth`. */
  readonly index: number
  readonly type: 'oauth2' | 'token' | 'custom'
  readonly kind: ConnectionKind
  readonly label?: string
  /** `redirect`: use the `start` route. `token`: use the `token` route. */
  readonly flow: 'redirect' | 'token' | 'none'
}

export interface NativeTypeSummary {
  /** For example `pull_request`. */
  readonly name: string
  readonly title: string
  readonly shared?: SharedType
}

export interface ConnectorSummary {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly auth: readonly ConnectorAuthSummary[]
  /** The number of actions. */
  readonly actions: number
  readonly risks: Readonly<Record<'read' | 'write' | 'destructive' | 'public', number>>
  /** The number of native types. */
  readonly types: number
  /**
   * The native types, with the shared type each maps onto. A browser uses it to find the
   * shared type of a `RecordRef` with no import of a connector package.
   */
  readonly nativeTypes: readonly NativeTypeSummary[]
  /** The connections of the tenant of the caller. */
  readonly connections: number
  readonly webhooks: boolean
  readonly webhookUrl?: string
  readonly callbackUrl?: string
}

export interface ActionsPage {
  readonly actions: readonly ActionMeta[]
  readonly total: number
  readonly cursor?: string
}

/** A `SyncState` with no cursor: the cursor is internal. */
export type SyncStatus = Omit<SyncState, 'cursor'>

export interface ConnectionDetail {
  readonly connection: Connection
  readonly sync: readonly SyncStatus[]
}

export type RunResponse<O = unknown> =
  | { readonly status: 'done'; readonly output?: O; readonly rateLimit?: RateLimit }
  | { readonly status: 'pending'; readonly approval: Approval }

export interface RecordResponse {
  readonly record: StoredRecord
}
export interface LinksResponse {
  readonly links: readonly Link[]
}

/** An RFC 9457 problem, as this server writes it. */
export interface Problem {
  readonly type: string
  readonly title: string
  readonly status: number
  readonly detail?: string
  /** A `BiscuitError` code, or a code of the server. */
  readonly code: string
  readonly errors?: readonly { readonly path: string; readonly message: string }[]
  readonly upstreamStatus?: number
  readonly rateLimit?: RateLimit
}
