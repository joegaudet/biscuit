// The contract of Biscuit. Each other package builds on these types.
// A change here is a change for each connector, the server, the store and the tools.

/** A JSON Schema object (draft 2020-12 subset). Inputs and outputs of actions use it. */
export type JsonSchema = { readonly [key: string]: unknown }

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

// ───────────────────────────── Actions ─────────────────────────────

/**
 * The risk of an action. The policy of the host app gets it with each write.
 * - `read`: changes nothing.
 * - `write`: changes data, and the change can be undone or is private.
 * - `destructive`: deletes or cannot be undone.
 * - `public`: other people see it (a message, a comment, a published page).
 */
export type Risk = 'read' | 'write' | 'destructive' | 'public'

export interface ActionMeta {
  /** Unique: `<connector>.<group>.<verb>`, for example `github.issues.create`. */
  readonly name: string
  /** The connector id, for example `github`. */
  readonly connector: string
  /** A short title for people. */
  readonly title: string
  /** What the action does. An agent reads this to pick a tool. */
  readonly description: string
  readonly risk: Risk
  /** JSON Schema of the input object. */
  readonly input: JsonSchema
  /** JSON Schema of the output, when the service gives one. */
  readonly output?: JsonSchema
  /** Which kinds of connection can run it. Default: both. */
  readonly identities?: readonly ConnectionKind[]
  /** OAuth scopes or permissions the action needs, when the schema states them. */
  readonly scopes?: readonly string[]
  /** `true` for an action that codegen wrote and no person reviewed. */
  readonly generated?: boolean
  /** The operation in the service schema that this action covers (for the parity check). */
  readonly operation?: string
  readonly deprecated?: boolean
}

export interface Action<I = unknown, O = unknown> extends ActionMeta {
  run(context: ActionContext, input: I): Promise<O>
}

export interface ActionContext {
  readonly connection: Connection
  /** `fetch` with the credentials of the connection, retries and rate-limit waits. */
  readonly http: HttpClient
  readonly tenant: string
  readonly signal?: AbortSignal
  /** Non-secret settings of the connector, from `createBiscuit({ settings })`. */
  readonly settings: Readonly<Record<string, Json>>
}

// Data actions. Codegen writes these: one object for each operation, no function.
// `restAction` and `graphqlAction` in core turn them into an `Action`.

export interface RestOperation extends ActionMeta {
  readonly kind: 'rest'
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** A path with `{name}` parts, relative to the base URL of the connector. */
  readonly path: string
  /** Where each top-level input key goes. A key with no entry goes in the JSON body. */
  readonly params: Readonly<Record<string, 'path' | 'query' | 'header' | 'body'>>
  /** How to send the body. Default `json`. */
  readonly encoding?: 'json' | 'form' | 'multipart'
  /** Set when the whole body is one input key (for example an array body). */
  readonly bodyKey?: string
  readonly pagination?: Pagination
}

export interface GraphqlOperation extends ActionMeta {
  readonly kind: 'graphql'
  readonly operationType: 'query' | 'mutation'
  /** The full GraphQL document. The input object is the variables. */
  readonly document: string
  /** The root field. The action returns `data[field]`. */
  readonly field: string
  readonly pagination?: Pagination
}

export type OperationManifest = RestOperation | GraphqlOperation

export type Pagination =
  | { readonly style: 'page'; readonly pageParam: string; readonly sizeParam?: string }
  | { readonly style: 'link-header' }
  | {
      readonly style: 'cursor'
      /** Input key that takes the cursor. */
      readonly cursorParam: string
      /** Dot path of the next cursor in the output. */
      readonly nextPath: string
      /** Dot path of the items in the output. */
      readonly itemsPath?: string
      readonly hasMorePath?: string
    }

// ───────────────────────────── Connections and auth ─────────────────────────────

/** `user`: a grant of one person. `install`: a bot or an app install of an organization. */
export type ConnectionKind = 'user' | 'install'

export type ConnectionStatus =
  'connecting' | 'backfill' | 'live' | 'degraded' | 'needs-reauth' | 'removed'

export interface Connection {
  readonly id: string
  readonly tenant: string
  readonly connector: string
  readonly kind: ConnectionKind
  /** The host-app user who owns a `user` connection. */
  readonly userId?: string
  /** The account in the service: a login, a team id, a workspace id. */
  readonly account: string
  readonly accountLabel?: string
  readonly status: ConnectionStatus
  readonly scopes: readonly string[]
  /** Non-secret facts: installation id, team id, base URL. */
  readonly meta: Readonly<Record<string, Json>>
  readonly createdAt: string
  readonly updatedAt: string
}

/** The secret part of a connection. Only the server holds it. It never goes in a tool result. */
export interface Credentials {
  readonly accessToken?: string
  readonly refreshToken?: string
  /** ISO time. */
  readonly expiresAt?: string
  readonly tokenType?: string
  /** Other secret values, for example a webhook verification token. */
  readonly extra?: Readonly<Record<string, string>>
}

export type AuthSpec = OAuth2Spec | TokenSpec | CustomAuthSpec

export interface OAuth2Spec {
  readonly type: 'oauth2'
  readonly kind: ConnectionKind
  readonly authorizeUrl: string
  readonly tokenUrl: string
  readonly scopes: readonly string[]
  /** Joins the scopes in the `scope` parameter of the authorize URL. Default `' '` (a space). */
  readonly scopeSeparator?: string
  /**
   * The body of the request to the token URL, for the code exchange and the standard refresh.
   * `form`: `application/x-www-form-urlencoded`. `json`: a JSON object. Default `form`.
   */
  readonly tokenRequest?: 'form' | 'json'
  /** The secret names that the connector needs, for example `clientId`, `clientSecret`. */
  readonly secrets: readonly string[]
  /** `basic`: client id and secret in a Basic header at the token URL. Default `body`. */
  readonly clientAuth?: 'body' | 'basic'
  readonly pkce?: boolean
  readonly extraAuthorizeParams?: Readonly<Record<string, string>>
  /** Reads the account from the token response. */
  identify(context: AuthContext, token: Readonly<Record<string, unknown>>): Promise<Identity>
  /** Optional: a refresh that is not the standard OAuth 2 refresh grant. */
  refresh?(context: AuthContext, credentials: Credentials): Promise<Credentials>
  /**
   * Optional: reads the credentials from a token response that is not the standard shape
   * (`access_token`, `refresh_token`, `expires_in`, `token_type`).
   */
  credentials?(token: Readonly<Record<string, unknown>>): Credentials
}

/** A fixed token or API key that an admin pastes, or that the host app supplies. */
export interface TokenSpec {
  readonly type: 'token'
  readonly kind: ConnectionKind
  readonly label: string
  readonly secrets: readonly string[]
  identify(context: AuthContext, credentials: Credentials): Promise<Identity>
}

/** Anything else, for example a GitHub App install that signs a JWT for each token. */
export interface CustomAuthSpec {
  readonly type: 'custom'
  readonly kind: ConnectionKind
  readonly label: string
  readonly secrets: readonly string[]
  /** The URL where the person starts, when there is one (an app install page). */
  startUrl?(context: AuthContext, state: string): string
  /** Handles the callback and returns the credentials and the account. */
  complete(
    context: AuthContext,
    params: Readonly<Record<string, string>>,
  ): Promise<{ credentials: Credentials; identity: Identity }>
  refresh?(
    context: AuthContext,
    connection: Connection,
    credentials: Credentials,
  ): Promise<Credentials>
}

export interface Identity {
  readonly account: string
  readonly accountLabel?: string
  readonly scopes?: readonly string[]
  readonly meta?: Readonly<Record<string, Json>>
}

export interface AuthContext {
  /** Reads a secret of the connector by name. Throws when it is missing. */
  secret(name: string): Promise<string>
  readonly fetch: typeof fetch
  readonly redirectUri: string
  readonly settings: Readonly<Record<string, Json>>
}

/** How the HTTP client puts credentials on a request. Default: `Authorization: Bearer <accessToken>`. */
export type Authorize = (
  request: { url: URL; headers: Headers },
  credentials: Credentials,
  connection: Connection,
) => void

// ───────────────────────────── HTTP ─────────────────────────────

export interface HttpRequest {
  readonly method?: string
  /** Absolute, or relative to the base URL of the connector. */
  readonly url: string
  readonly query?: Readonly<Record<string, unknown>>
  readonly headers?: Readonly<Record<string, string>>
  readonly json?: unknown
  readonly form?: Readonly<Record<string, unknown>>
  readonly body?: BodyInit
  readonly signal?: AbortSignal
  /**
   * Credentials go only to the origin of the base URL of the connector. `true` also sends them
   * to another origin (an upload host of the same service). `false` sends none.
   */
  readonly auth?: boolean
}

export interface HttpResponse<T = unknown> {
  readonly status: number
  readonly headers: Headers
  readonly data: T
}

export interface HttpClient {
  request<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>>
}

/**
 * What a connector says a response means, when the status alone does not say it.
 *
 * - `rate-limited`: the limit is used up. The client waits and tries again, then fails with
 *   `RATE_LIMITED`. `retryAfterSeconds` is the wait. `resetAt` is an ISO time, used when
 *   `retryAfterSeconds` is absent. With neither, the client reads `Retry-After`, then
 *   `Connector.rateLimit`, then backs off.
 * - `needs-reauth`: the token is not valid. The client refreshes one time and tries again, then
 *   fails with `NEEDS_REAUTH`.
 * - `error`: the call failed. The client throws `UPSTREAM` with this message. Never put a secret
 *   in the message.
 */
export type ResponseClass =
  | {
      readonly kind: 'rate-limited'
      readonly resetAt?: string
      readonly retryAfterSeconds?: number
    }
  | { readonly kind: 'needs-reauth' }
  | { readonly kind: 'error'; readonly message: string }

export interface RateLimit {
  readonly limit?: number
  readonly remaining?: number
  /** ISO time when the limit resets, or when a `Retry-After` wait ends. */
  readonly resetAt?: string
}

// ───────────────────────────── Records, shared types, links ─────────────────────────────

/** One mirrored record of a service, in its native shape. */
export interface MirrorRecord {
  readonly connector: string
  /** The native type, for example `pull_request`, `message`, `issue`. */
  readonly type: string
  /** The id in the service. Unique in (connector, type, connection account). */
  readonly id: string
  readonly data: Json
  /** The URL of the record for a person, when it has one. */
  readonly url?: string
  /** The text of the record for search and for the link pass. */
  readonly text?: string
  readonly title?: string
  /** ISO time of the last change in the service. */
  readonly updatedAt?: string
  /** `true` when the service deleted it. */
  readonly deleted?: boolean
  /** The shared type that this record maps onto, when it has one. */
  readonly shared?: SharedRecord
  /** The container that decides who can see it: a channel id, a repo, a page. */
  readonly scope?: string
}

export type SharedType = 'person' | 'message' | 'thread' | 'work-item' | 'repo' | 'event'

export interface Person {
  readonly type: 'person'
  readonly name: string
  readonly handle?: string
  readonly email?: string
  readonly avatarUrl?: string
  readonly bot?: boolean
}
export interface Message {
  readonly type: 'message'
  readonly body: string
  readonly author?: RecordRef
  readonly thread?: RecordRef
  readonly sentAt?: string
}
export interface Thread {
  readonly type: 'thread'
  readonly title?: string
  /** The channel, issue or page that holds the thread. */
  readonly container?: string
  readonly author?: RecordRef
  readonly startedAt?: string
  readonly resolved?: boolean
}
export interface WorkItem {
  readonly type: 'work-item'
  readonly title: string
  readonly body?: string
  /** The key a person uses: `#123`, `ENG-42`. */
  readonly key?: string
  readonly state: 'open' | 'in-progress' | 'done' | 'cancelled'
  /** The native state name. */
  readonly stateLabel?: string
  /** `issue`, `pull-request`, `page`, `flag` and so on. */
  readonly kind: string
  readonly author?: RecordRef
  readonly assignees?: readonly RecordRef[]
  readonly repo?: RecordRef
  readonly labels?: readonly string[]
  readonly createdAt?: string
  readonly closedAt?: string
}
export interface Repo {
  readonly type: 'repo'
  readonly name: string
  readonly fullName?: string
  readonly description?: string
  readonly private?: boolean
  readonly defaultBranch?: string
}

/** `confirmed`: it is planned. `tentative`: it is not sure yet. `cancelled`: it does not occur. */
export type EventStatus = 'confirmed' | 'tentative' | 'cancelled'
/** `busy`: the event takes the time of its calendar. `free`: it does not (iCalendar `TRANSPARENT`). */
export type EventTransparency = 'busy' | 'free'
/** The answer of one attendee. `needs-action`: no answer yet. */
export type AttendeeResponse = 'needs-action' | 'accepted' | 'declined' | 'tentative'
/** `resource`: a room or a piece of equipment, not a person. */
export type AttendeeRole = 'required' | 'optional' | 'resource'

/** The organizer or one attendee. A guest from outside the service has an email and no record. */
export interface EventParty {
  /** The mirrored person, when the connector has one. */
  readonly person?: RecordRef
  readonly name?: string
  readonly email?: string
}
export interface EventAttendee extends EventParty {
  readonly response: AttendeeResponse
  readonly role?: AttendeeRole
}
/** How an event repeats. Only the main event of a series has it. */
export interface EventRecurrence {
  /** An RFC 5545 rule with no `RRULE:` in front: `FREQ=WEEKLY;BYDAY=MO;COUNT=10`. */
  readonly rule?: string
  /** More start times (`RDATE`), in the form of `start`. */
  readonly dates?: readonly string[]
  /** Start times that the series skips (`EXDATE`), in the form of `start`. */
  readonly exceptions?: readonly string[]
}
/**
 * One event of a calendar. The interface name is not `Event`, because that is a DOM type.
 *
 * `start` and `end` have one of three forms, and the two have the same form:
 * - A time with a zone: RFC 3339 with `Z` or an offset, `2026-03-09T16:00:00Z`. Prefer `Z`.
 * - An all-day event: a date, `2026-03-09`. `allDay` is `true`.
 * - A floating time: a local time with no offset, `2026-03-09T09:00:00`. It is the same wall
 *   time in each zone, and `timeZone` is absent.
 *
 * `end` is exclusive: an all-day event of one day ends on the next date.
 */
export interface CalendarEvent {
  readonly type: 'event'
  readonly title?: string
  readonly description?: string
  readonly start: string
  readonly end: string
  readonly allDay?: boolean
  /** The IANA zone of the wall time of the event: `America/Vancouver`. A series repeats in it. */
  readonly timeZone?: string
  readonly status: EventStatus
  /** A booking page reads only this, `status`, `start` and `end` (see `busyBlock`). */
  readonly transparency: EventTransparency
  readonly location?: string
  /** The address of the call of the event. */
  readonly meetingUrl?: string
  readonly organizer?: EventParty
  readonly attendees?: readonly EventAttendee[]
  /** The calendar record that holds the event. */
  readonly calendar?: RecordRef
  /** The iCalendar `UID`. Each copy of one event, in each calendar, has the same one. */
  readonly uid?: string
  readonly recurrence?: EventRecurrence
  /** On one changed instance of a series: the main event of the series. */
  readonly series?: RecordRef
  /** On one instance of a series: its start in the rule (`RECURRENCE-ID`), in the form of `start`. */
  readonly occurrenceId?: string
}
export type SharedRecord = Person | Message | Thread | WorkItem | Repo | CalendarEvent

/** Points at a mirrored record. */
export interface RecordRef {
  readonly connector: string
  readonly type: string
  readonly id: string
}

export interface Link {
  readonly from: RecordRef
  readonly to: RecordRef
  /** `mentions`: a URL or key in the text. `same-person`: a people rule. Or a connector word. */
  readonly relation: 'mentions' | 'same-person' | (string & {})
  /** What made the link: `url`, `key`, `rule:<name>`, `connector`. */
  readonly source: string
}

/** Finds the record that a URL or a key in some text points at. */
export interface Reference {
  /** A pattern with the `g` flag. Each match is one candidate. */
  readonly pattern: RegExp
  /** Returns the ref of a match, or `undefined` to skip it. */
  resolve(match: RegExpExecArray): RecordRef | undefined
}

/** A rule of the host app that says when two people are one person. */
export interface PersonRule {
  readonly name: string
  /** A key of a person. Two people with one key are the same. `undefined`: no key. */
  key(person: Person, record: MirrorRecord): string | undefined
}

// ───────────────────────────── Webhooks and sync ─────────────────────────────

export interface WebhookRequest {
  readonly headers: Readonly<Record<string, string>>
  /** The exact bytes of the body, as text. Signatures are over this. */
  readonly rawBody: string
  readonly query: Readonly<Record<string, string>>
}

export interface WebhookSpec {
  /**
   * Checks the signature. Throws `BiscuitError('WEBHOOK_SIGNATURE')` for a bad one.
   * May answer the service directly (a URL verification challenge).
   */
  verify(
    request: WebhookRequest,
    context: AuthContext,
  ): Promise<{ response?: { status: number; body: string; contentType?: string } } | void>
  /** A unique id of the delivery, to drop a resend. */
  deliveryId?(request: WebhookRequest): string | undefined
  /** The account of the connection that the event belongs to. */
  account(request: WebhookRequest): string | undefined
  /** Turns the event into changes of the mirror. */
  changes(request: WebhookRequest, context: SyncContext): Promise<readonly Change[]>
}

export type Change =
  | { readonly op: 'upsert'; readonly record: MirrorRecord }
  | { readonly op: 'delete'; readonly ref: RecordRef }
  /** The event says a record changed but does not hold it: read it again. */
  | { readonly op: 'refetch'; readonly ref: RecordRef }

export interface SyncContext extends ActionContext {
  /** Reads a record that the mirror already has. */
  record(ref: RecordRef): Promise<MirrorRecord | undefined>
}

/** One stream of records that the worker keeps current: issues, messages, pages. */
export interface SyncResource {
  /** Unique in the connector, for example `issues`. */
  readonly name: string
  /** The native types that the stream writes. */
  readonly types: readonly string[]
  /** Seconds between polls when no webhook covers it. Default 300. */
  readonly pollSeconds?: number
  /**
   * Reads one page. `cursor` is `undefined` at the start of a backfill. The worker stores the
   * returned cursor and passes it to the next call. `done: true` ends the pass; the next poll
   * starts from `nextPoll` (for example a `since` time), or from the last cursor.
   */
  pull(context: SyncContext, cursor: string | undefined): Promise<SyncPage>
  /** Reads one record again, for a `refetch` change. */
  fetch?(context: SyncContext, ref: RecordRef): Promise<MirrorRecord | undefined>
}

export interface SyncPage {
  readonly changes: readonly Change[]
  readonly cursor?: string
  readonly done: boolean
  readonly nextPoll?: string
}

// ───────────────────────────── Connectors ─────────────────────────────

export interface NativeType {
  /** For example `pull_request`. */
  readonly name: string
  readonly title: string
  readonly schema?: JsonSchema
  /** The shared type it maps onto. */
  readonly shared?: SharedType
}

export interface Connector {
  /** For example `github`. Lower case, no dots. */
  readonly id: string
  readonly name: string
  readonly description?: string
  /** Base URL for relative request URLs. A function reads it from the connection. */
  readonly baseUrl: string | ((connection: Connection) => string)
  readonly auth: readonly AuthSpec[]
  readonly authorize?: Authorize
  /** Headers on each request, for example an API version. */
  readonly headers?: Readonly<Record<string, string>>
  readonly actions: readonly Action[]
  readonly types: readonly NativeType[]
  readonly webhooks?: WebhookSpec
  readonly sync?: readonly SyncResource[]
  /** Finds records of this connector in the text of any record. */
  readonly references?: readonly Reference[]
  /** Reads the rate limit from a response. */
  rateLimit?(response: { status: number; headers: Headers }): RateLimit | undefined
  /**
   * Optional: says what a response means. The HTTP client calls it for each response, of any
   * status, before its own rules. `undefined` leaves the response to the default rules (429 is a
   * rate limit, 401 needs a new grant, each other status that is not 2xx is `UPSTREAM`).
   *
   * `data` is the parsed body. It is `undefined` for a body that is not text or JSON: the client
   * does not read a binary body to classify it. Use it for a service that reports a rate limit
   * with a 403 or a 400, or an error in a 200 body.
   */
  classify?(response: {
    status: number
    headers: Headers
    data: unknown
  }): ResponseClass | undefined
  /** The schema operations that have no action on purpose, with the reason (parity check). */
  readonly skipped?: Readonly<Record<string, string>>
}

// ───────────────────────────── Policy (the host app owns it) ─────────────────────────────

/** Who makes a call. The host app builds it for each request. */
export interface Caller {
  readonly tenant: string
  /** The host-app user, when a person or their agent makes the call. */
  readonly userId?: string
  /** A name for the agent or the client, for the audit log. */
  readonly agent?: string
  /** Anything else that the policy of the host app needs. */
  readonly claims?: Readonly<Record<string, Json>>
}

export interface WriteRequest {
  readonly action: ActionMeta
  readonly input: unknown
  readonly connection: Connection
  readonly caller: Caller
}

export type WriteDecision =
  | { readonly decision: 'run' }
  | { readonly decision: 'ask'; readonly reason?: string }
  | { readonly decision: 'refuse'; readonly reason: string }

export interface Query {
  /** Limit to these connectors. */
  readonly connectors?: readonly string[]
  /** A native type name, or a shared type with `shared: true`. */
  readonly type?: string
  readonly shared?: boolean
  /**
   * Equality filters on dot paths of `data` (or of the shared record with `shared: true`).
   * Each entry must match.
   *
   * - A scalar (string, number, boolean, `null`): the value at the path equals it. It does not
   *   match a list that holds the value.
   * - An array or an object: the value at the path equals it strictly. The order of a list
   *   counts. The order of the keys of an object does not.
   * - A part of a path that is a number is an index of a list: `labels.0`.
   * - A path with an empty part (`a..b`) is an error.
   */
  readonly where?: Readonly<Record<string, Json>>
  /** Full-text and semantic search. */
  readonly search?: string
  readonly ids?: readonly string[]
  /** Only records with a link to this record. */
  readonly linkedTo?: RecordRef
  readonly updatedSince?: string
  readonly limit?: number
  readonly cursor?: string
  readonly order?: 'updated-desc' | 'updated-asc' | 'relevance'
}

/**
 * What the host app lets a caller see. `scopes: 'all'` means each scope of the connection.
 * `{}` shows each record of the tenant: the runtime passes it in development mode with no policy.
 */
export interface Visibility {
  /** Only these connections. `undefined`: each connection of the tenant. */
  readonly connections?: readonly string[]
  /**
   * Only records with one of these `scope` values, for each connector.
   *
   * Fail closed: when `scopes` is set, a connector that it does not name is hidden. `{}` hides
   * each record. `undefined` puts no limit on the scopes.
   */
  readonly scopes?: Readonly<Record<string, readonly string[] | 'all'>>
}

export interface Policy {
  /** Called before each action with a risk other than `read`. With no policy, a write is refused. */
  approveWrite(request: WriteRequest): Promise<WriteDecision> | WriteDecision
  /**
   * Called before each query of the mirror. Returns what the caller can see, or `'refuse'`.
   * With no policy, a query is refused unless `createBiscuit({ mode: 'development' })`.
   */
  filterQuery(query: Query, caller: Caller): Promise<Visibility | 'refuse'> | Visibility | 'refuse'
  /** Picks the connection for a call when the caller did not name one. */
  pickConnection?(
    connections: readonly Connection[],
    action: ActionMeta,
    caller: Caller,
  ): Connection | undefined
}

export interface Approval {
  readonly id: string
  readonly tenant: string
  readonly action: string
  readonly input: unknown
  readonly connectionId: string
  readonly caller: Caller
  readonly risk: Risk
  readonly reason?: string
  readonly state: 'pending' | 'approved' | 'rejected' | 'expired' | 'failed'
  readonly createdAt: string
  readonly decidedAt?: string
  readonly decidedBy?: string
  /** The output of the action after approval, or the error text. */
  readonly result?: unknown
  readonly error?: string
}

/** The answer of `biscuit.run`. */
export type RunResult<O = unknown> =
  | { readonly status: 'done'; readonly output: O; readonly rateLimit?: RateLimit }
  | { readonly status: 'pending'; readonly approval: Approval }

// ───────────────────────────── Store (implemented by @biscuit-ts/store) ─────────────────────────────

export interface QueryPage {
  readonly records: readonly StoredRecord[]
  readonly cursor?: string
}

export interface StoredRecord extends MirrorRecord {
  readonly tenant: string
  readonly connectionId: string
  readonly syncedAt: string
  /** Search rank, when the query had `search`. */
  readonly score?: number
}

export interface SyncState {
  readonly connectionId: string
  readonly resource: string
  readonly cursor?: string
  readonly phase: 'backfill' | 'poll'
  readonly lastRunAt?: string
  readonly nextRunAt?: string
  readonly error?: string
  readonly records: number
}

/** A lease that `Store.lease` gave. Only the holder of the token can renew or release it. */
export interface Lease {
  /** The owner token. Unique for each acquire. */
  readonly token: string
  /**
   * Moves the expiry to `ttlMs` from now (default: the ttl of the acquire). `false` when the
   * lease is lost: it expired and another holder took it, or it was released.
   */
  renew(ttlMs?: number): Promise<boolean>
  /** Gives the lease up. Does nothing when another holder has it. */
  release(): Promise<void>
}

/**
 * The storage contract. `@biscuit-ts/store` implements it for Postgres and `memoryStore` of this
 * package implements it in memory. `storeConformance` of `@biscuit-ts/store/conformance` checks
 * an implementation.
 *
 * Rules for each implementation:
 *
 * - **Tenant.** Each method that takes a tenant (or a value that holds one) throws when the
 *   tenant is empty. It never returns an empty answer for it. A row of one tenant is never
 *   visible to another tenant.
 * - **Connection ids** are unique in the whole store, not only in a tenant. This is why the
 *   methods that take only a `connectionId` need no tenant.
 * - **Records** are unique by tenant, connection, connector, type and id. Two connections of a
 *   tenant can hold the same record.
 */
export interface Store {
  // connections
  /** Throws when the id exists already, in any tenant. */
  createConnection(
    connection: Omit<Connection, 'createdAt' | 'updatedAt'>,
    credentials: Credentials,
  ): Promise<Connection>
  getConnection(tenant: string, id: string): Promise<Connection | undefined>
  listConnections(
    tenant: string,
    filter?: { connector?: string; userId?: string },
  ): Promise<readonly Connection[]>
  /** For a webhook: the connections of an account, in each tenant. */
  findConnections(connector: string, account: string): Promise<readonly Connection[]>
  updateConnection(
    tenant: string,
    id: string,
    patch: Partial<Pick<Connection, 'status' | 'scopes' | 'meta' | 'accountLabel'>>,
  ): Promise<Connection>
  removeConnection(tenant: string, id: string): Promise<void>
  getCredentials(connectionId: string): Promise<Credentials | undefined>
  setCredentials(connectionId: string, credentials: Credentials): Promise<void>

  // mirror
  /**
   * Writes the changes as the records of this connection. Returns the refs that changed: an
   * upsert with the same content is not a change, and a delete of an unknown record is not one.
   * Ignores `refetch`. A delete also removes the links from and to the record, when no other
   * connection of the tenant holds it. Throws when the store has no connection with this id in
   * `connection.tenant`.
   */
  applyChanges(connection: Connection, changes: readonly Change[]): Promise<readonly RecordRef[]>
  /** The newest live copy of the record, of any connection of the tenant. */
  getRecord(tenant: string, ref: RecordRef): Promise<StoredRecord | undefined>
  /**
   * Returns one row for each copy of a record that the visibility shows. See `Query.where` for
   * the filter rules and `Visibility.scopes` for the fail-closed rule. The limit is 50 by
   * default and 500 at most.
   */
  query(tenant: string, query: Query, visibility: Visibility): Promise<QueryPage>
  putLinks(tenant: string, links: readonly Link[]): Promise<void>
  /** Removes the links that one source made from a record, before the link pass writes new ones. */
  clearLinks(tenant: string, from: RecordRef, source?: string): Promise<void>
  links(tenant: string, ref: RecordRef): Promise<readonly Link[]>

  // sync
  getSyncState(connectionId: string, resource: string): Promise<SyncState | undefined>
  setSyncState(state: SyncState): Promise<void>
  listSyncStates(connectionId: string): Promise<readonly SyncState[]>
  /**
   * `true` the first time it sees the delivery id. Atomic: of two claims at one time, one wins.
   *
   * `connector` is any string that is not empty. Do not check it against the connector list:
   * the runtime also claims with `biscuit.approval` and `biscuit.oauth-state`.
   */
  claimDelivery(connector: string, deliveryId: string): Promise<boolean>
  /**
   * Optional: forgets a claimed delivery id, so the service can send it again. The runtime calls
   * it when a verified webhook fails after the claim.
   */
  releaseDelivery?(connector: string, deliveryId: string): Promise<void>
  /**
   * Optional: takes the lease of a key for `ttlMs`. Returns `undefined` while another holder has
   * a lease that did not expire. Atomic: of two calls at one time, one wins. An expired lease can
   * be taken over; the renew of the old holder then returns `false`.
   *
   * The store measures the expiry with its own clock (the database clock in Postgres), so the
   * clocks of the callers do not matter. The worker uses it so one worker runs a resource.
   */
  lease?(key: string, ttlMs: number): Promise<Lease | undefined>
  /**
   * Optional: the connections of each tenant that are not removed, in pages and in a stable order. The
   * default page is 100 and the largest is 500. With it, the worker needs no list of tenants.
   * Server code only: it crosses tenants, so never pass its answer to a caller.
   */
  listSyncableConnections?(options?: {
    limit?: number
    cursor?: string
  }): Promise<{ connections: readonly Connection[]; cursor?: string }>

  // approvals
  createApproval(approval: Approval): Promise<Approval>
  getApproval(tenant: string, id: string): Promise<Approval | undefined>
  listApprovals(
    tenant: string,
    filter?: { state?: Approval['state'] },
  ): Promise<readonly Approval[]>
  /**
   * Changes an approval. Throws when the tenant has no such approval.
   *
   * A patch with `state` is a compare-and-set. It applies only from a state that allows it:
   *
   * | To                                           | From                  |
   * | -------------------------------------------- | --------------------- |
   * | `approved`, `rejected`, `expired`, `failed`  | `pending`             |
   * | `failed`                                     | `approved`            |
   *
   * - A second `expired` on an expired approval changes nothing and returns the approval.
   * - Each other change of state throws. Of two approves at one time, one wins and one throws.
   * - A patch with no `state` (for example `{ result }`) always applies.
   * - Only `state`, `decidedAt`, `decidedBy`, `reason`, `result` and `error` change. The id, the
   *   tenant, the action, the input and the caller never change.
   */
  updateApproval(tenant: string, id: string, patch: Partial<Approval>): Promise<Approval>
}

/** Reads the secrets of a connector: client id, client secret, signing key. Till implements it. */
export type SecretSource = (connector: string, name: string) => Promise<string | undefined>

/** A record that a change removed, with the scope it had in this connection before the delete. */
export interface RemovedRecord {
  readonly ref: RecordRef
  /** The scope of the copy of this connection, read before the delete. Absent when it had none. */
  readonly scope?: string
  readonly connectionId: string
}

/** Gets each change of the mirror, after the store has it. `@biscuit-ts/dovetail` listens here. */
export type ChangeListener = (event: {
  tenant: string
  connection: Connection
  records: readonly StoredRecord[]
  deleted: readonly RecordRef[]
  /**
   * One entry for each ref of `deleted`, in the same order, with the scope the record had. The
   * runtime always sets it. It is optional so that an event built by hand stays valid.
   */
  removed?: readonly RemovedRecord[]
}) => void | Promise<void>
