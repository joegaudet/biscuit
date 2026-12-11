// The native types of Benchdog and the pure functions that map them to `MirrorRecord`s.
//
// `scope` is the environment: Benchdog gives a user one role for each environment, so the
// environment decides who can see a flag, a segment, an audit entry or an approval.
//
// No type maps onto a shared type. See the README, "The mirror".
import { isArray, isBoolean, isNumber, isPlainObject, isString } from '@sindresorhus/is'
import type { Change, Json, MirrorRecord, NativeType, RecordRef } from '@biscuit-ts/core'

export const CONNECTOR = 'benchdog'

export const types: readonly NativeType[] = [
  { name: 'environment', title: 'Environment' },
  { name: 'flag', title: 'Flag in an environment' },
  { name: 'segment', title: 'Segment in an environment' },
  { name: 'audit_entry', title: 'Audit entry' },
  { name: 'approval', title: 'Approval request of Benchdog' },
]

export interface RecordOptions {
  /** The URL of the dashboard, for the `url` of a flag. From `connection.meta.dashboardUrl`. */
  readonly dashboardUrl?: string
  /** The time of the change, when an audit entry gives it. */
  readonly updatedAt?: string
}

type Obj = Readonly<Record<string, unknown>>

/** The id of a flag or a segment in the mirror: `<environment>/<key>`. */
export function scopedId(environment: string, key: string): string {
  return `${environment}/${key}`
}

export function ref(type: string, id: string): RecordRef {
  return { connector: CONNECTOR, type, id }
}

function iso(value: unknown): string | undefined {
  if (!isString(value)) return undefined
  const time = Date.parse(value)
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}

/** The dashboard URL of a flag: the route `/flags/:key`, as a hash route. */
export function flagUrl(dashboardUrl: string, key: string): string {
  return `${dashboardUrl.replace(/\/+$/, '')}/#/flags/${encodeURIComponent(key)}`
}

/** A short line for search: the state of the flag in words. */
function flagText(environment: string, flag: Obj): string {
  const key = String(flag.key)
  const parts = [`Flag ${key} in ${environment}`]
  if (isBoolean(flag.enabled)) parts.push(flag.enabled ? 'enabled' : 'disabled')
  if (isString(flag.type)) parts.push(`type ${flag.type}`)
  if (isString(flag.owner)) parts.push(`owner ${flag.owner}`)
  if (isArray(flag.tags) && flag.tags.length > 0) parts.push(`tags ${flag.tags.join(', ')}`)
  const gates = isPlainObject(flag.gates) ? flag.gates : {}
  if (isNumber(gates.percentageOfActors)) parts.push(`${gates.percentageOfActors}% of actors`)
  if (isNumber(gates.percentageOfTime)) parts.push(`${gates.percentageOfTime}% of time`)
  if (isArray(gates.groups) && gates.groups.length > 0)
    parts.push(`groups ${gates.groups.join(', ')}`)
  return parts.join('. ')
}

/** One flag of one environment. `flag` is the flag as `GET /environments/{env}/flags` gives it. */
export function flagToRecord(
  environment: string,
  flag: Obj,
  options: RecordOptions = {},
): MirrorRecord {
  const key = String(flag.key)
  return {
    connector: CONNECTOR,
    type: 'flag',
    id: scopedId(environment, key),
    data: { environment, ...(flag as Record<string, Json>) },
    title: key,
    text: flagText(environment, flag),
    scope: environment,
    ...(options.dashboardUrl ? { url: flagUrl(options.dashboardUrl, key) } : {}),
    ...(options.updatedAt ? { updatedAt: options.updatedAt } : {}),
  }
}

/** One segment of one environment: a name and an expression. */
export function segmentToRecord(
  environment: string,
  name: string,
  expression: unknown,
  options: RecordOptions = {},
): MirrorRecord {
  return {
    connector: CONNECTOR,
    type: 'segment',
    id: scopedId(environment, name),
    data: { environment, name, expression: expression as Json },
    title: name,
    text: `Segment ${name} in ${environment}: ${JSON.stringify(expression)}`,
    scope: environment,
    ...(options.updatedAt ? { updatedAt: options.updatedAt } : {}),
  }
}

/** Each flag and each segment of a flag set (`GET /environments/{env}/flags`). */
export function flagSetToRecords(
  environment: string,
  flagSet: unknown,
  options: RecordOptions = {},
): MirrorRecord[] {
  if (!isPlainObject(flagSet)) return []
  const records: MirrorRecord[] = []
  const flags = isPlainObject(flagSet.flags) ? flagSet.flags : {}
  for (const [key, flag] of Object.entries(flags)) {
    if (isPlainObject(flag)) records.push(flagToRecord(environment, { ...flag, key }, options))
  }
  const segments = isPlainObject(flagSet.segments) ? flagSet.segments : {}
  for (const [name, expression] of Object.entries(segments)) {
    records.push(segmentToRecord(environment, name, expression, options))
  }
  return records
}

/** `true` for a value with the fields of an audit entry that the connector needs. */
export function isAuditEntry(value: unknown): value is Obj & {
  seq: number
  environment: string
  action: string
} {
  return (
    isPlainObject(value) &&
    Number.isInteger(value.seq) &&
    isString(value.environment) &&
    value.environment !== '' &&
    isString(value.action)
  )
}

/** One line for a person: who, what, where, why. The same words as `describeEntry` of Benchdog. */
export function describeEntry(entry: Obj): string {
  const actor = isPlainObject(entry.actor) ? entry.actor : {}
  const who = isString(actor.name) ? actor.name : String(actor.id ?? 'unknown')
  const what = isString(entry.flag) ? entry.flag : isString(entry.segment) ? entry.segment : ''
  const why = isString(entry.reason) && entry.reason !== '' ? `. Reason: ${entry.reason}` : ''
  return `${who}: ${String(entry.action)} ${what} in ${String(entry.environment)}${why}`
}

/** One entry of the audit hash chain. The id is `<environment>/<seq>`. */
export function auditEntryToRecord(entry: Obj): MirrorRecord {
  const environment = String(entry.environment)
  const what = isString(entry.flag) ? entry.flag : isString(entry.segment) ? entry.segment : ''
  const at = iso(entry.at)
  return {
    connector: CONNECTOR,
    type: 'audit_entry',
    id: scopedId(environment, String(entry.seq)),
    data: entry as Json,
    title: `${String(entry.action)} ${what}`.trim(),
    text: describeEntry(entry),
    scope: environment,
    ...(at ? { updatedAt: at } : {}),
  }
}

/**
 * An approval request of Benchdog. The OpenAPI document says `change` is
 * `{ operation, key, body }`. The code stores `{ kind, flag | key | name }`. Both are read.
 */
export function approvalToRecord(approval: Obj): MirrorRecord {
  const environment = String(approval.environment)
  const change = isPlainObject(approval.change) ? approval.change : {}
  const operation = isString(change.operation) ? change.operation : String(change.kind ?? 'change')
  const flag = isPlainObject(change.flag) ? change.flag.key : undefined
  const target = [change.key, flag, change.name].find(isString) ?? ''
  const reason =
    isString(approval.reason) && approval.reason !== '' ? `. Reason: ${approval.reason}` : ''
  const at = iso(approval.requestedAt)
  return {
    connector: CONNECTOR,
    type: 'approval',
    id: String(approval.id),
    data: approval as Json,
    title: `${operation} ${target}`.trim(),
    text: `${String(approval.requestedBy)} asks for ${operation} ${target} in ${environment} (${String(approval.state)})${reason}`,
    scope: environment,
    ...(at ? { updatedAt: at } : {}),
  }
}

/** An environment. Its scope is its own name. */
export function environmentToRecord(environment: Obj): MirrorRecord {
  const name = String(environment.name)
  return {
    connector: CONNECTOR,
    type: 'environment',
    id: name,
    data: environment as Json,
    title: name,
    text: `Environment ${name}${environment.protected === true ? ' (protected: a change needs an approval)' : ''}`,
    scope: name,
  }
}

/**
 * The changes of the mirror that one audit entry gives: the affected flag or segment.
 *
 * - An entry with `after` holds the new flag (or `{ expression }` of a segment): an upsert.
 * - `flag.delete` and `segment.delete`, or an entry with `before` and no `after`: a delete.
 * - Any other entry that names a flag: a `refetch`, so the worker reads the flag again.
 */
export function entryChanges(entry: unknown, options: RecordOptions = {}): Change[] {
  if (!isAuditEntry(entry)) return []
  const { environment } = entry
  const updatedAt = iso(entry.at)
  const recordOptions = { ...options, ...(updatedAt ? { updatedAt } : {}) }
  const after = isPlainObject(entry.after) ? entry.after : undefined
  const before = isPlainObject(entry.before) ? entry.before : undefined
  if (isString(entry.flag) && entry.flag !== '') {
    const target = ref('flag', scopedId(environment, entry.flag))
    if (after) {
      return [
        {
          op: 'upsert',
          record: flagToRecord(environment, { ...after, key: entry.flag }, recordOptions),
        },
      ]
    }
    if (entry.action === 'flag.delete' || before) return [{ op: 'delete', ref: target }]
    return [{ op: 'refetch', ref: target }]
  }
  if (isString(entry.segment) && entry.segment !== '') {
    if (after && 'expression' in after) {
      return [
        {
          op: 'upsert',
          record: segmentToRecord(environment, entry.segment, after.expression, recordOptions),
        },
      ]
    }
    return [{ op: 'delete', ref: ref('segment', scopedId(environment, entry.segment)) }]
  }
  return []
}
