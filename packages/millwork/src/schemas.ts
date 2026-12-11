// The WarpDrive schemas of the shared types, in the JSON form of Millwork.
import { isFunction } from '@sindresorhus/is'
import type {
  EventAttendee,
  EventParty,
  EventRecurrence,
  EventStatus,
  EventTransparency,
  Json,
  RecordRef,
  SharedType,
  WorkItem,
} from '@biscuit-ts/core'
import { transformations, valueField, type ValueRef } from '@millwork-ts/warp-drive'
import type { Store } from '@warp-drive/core'
import { withDefaults, type Transformation } from '@warp-drive/core/reactive'
import { Type } from '@warp-drive/core/types/symbols'
import { datetime, eventStatus, eventTransparency, workItemState } from './codecs.js'
import { LINK_TYPE, sharedType } from './names.js'
import { REF_FIELDS, SHARED_REF_FIELDS, type JsonApiResource } from './resource.js'

/** The schema service of a store: `store.schema`. */
export type SchemaService = Store['schema']

export type ResourceSchema = ReturnType<typeof withDefaults>
type FieldList = Parameters<typeof withDefaults>[0]['fields']
type Field = FieldList[number]

export interface SchemaOptions {
  /**
   * The codec of each time field: a Millwork codec or its registered name, such as
   * `'luxon:datetime'`. Default: `datetime` of this package, which gives a frozen `Date`.
   */
  readonly datetime?: ValueRef
}

const plain = (...names: string[]): Field[] => names.map(name => valueField(name))

function relationships(shared: SharedType): Field[] {
  return SHARED_REF_FIELDS[shared].map((name): Field => {
    const field = REF_FIELDS[name] as (typeof REF_FIELDS)[string]
    const options = {
      async: false,
      inverse: null,
      linksMode: true,
      // The thread of a message can be a work item: a comment of an issue.
      ...(name === 'thread' ? { polymorphic: true } : {}),
    }
    return {
      kind: field.many ? 'hasMany' : 'belongsTo',
      name: field.relationship,
      type: sharedType(field.fallback),
      options,
    } as Field
  })
}

/** The schema of one shared type. */
export function sharedSchema(shared: SharedType, options: SchemaOptions = {}): ResourceSchema {
  const time = (name: string): Field => valueField(name, options.datetime ?? datetime)
  const own: Record<SharedType, Field[]> = {
    person: [...plain('name', 'handle', 'email', 'avatarUrl', 'bot')],
    message: [...plain('body', 'author', 'thread'), time('sentAt')],
    thread: [...plain('container', 'author', 'resolved'), time('startedAt')],
    'work-item': [
      ...plain('body', 'key', 'stateLabel', 'kind', 'author', 'assignees', 'repo', 'labels'),
      valueField('state', workItemState),
      time('createdAt'),
      time('closedAt'),
    ],
    repo: [...plain('name', 'fullName', 'description', 'private', 'defaultBranch')],
    event: [
      // `start`, `end` and `occurrenceId` are a time, a date or a floating time. They stay text.
      ...plain('description', 'start', 'end', 'allDay', 'timeZone', 'location', 'meetingUrl'),
      ...plain('organizer', 'attendees', 'calendar', 'uid', 'recurrence', 'series', 'occurrenceId'),
      valueField('status', eventStatus),
      valueField('transparency', eventTransparency),
    ],
  }
  return withDefaults({
    type: sharedType(shared),
    fields: [
      ...plain('url', 'title', 'connector', 'nativeType', 'nativeId'),
      time('updatedAt'),
      ...own[shared],
      ...relationships(shared),
    ],
  })
}

/** The schema of a `biscuit-link` resource. */
export function linkSchema(): ResourceSchema {
  return withDefaults({
    type: LINK_TYPE,
    fields: plain('relation', 'source', 'from', 'to', 'fromId', 'toId'),
  })
}

/** The schemas of the six shared types and of a link, for the `schemas` of a store. */
export function sharedSchemas(options: SchemaOptions = {}): ResourceSchema[] {
  return [
    ...(['person', 'message', 'thread', 'work-item', 'repo', 'event'] as const).map(shared =>
      sharedSchema(shared, options),
    ),
    linkSchema(),
  ]
}

export interface RegisterOptions extends SchemaOptions {
  /** More schemas, such as the results of `nativeSchema`. */
  readonly schemas?: readonly ResourceSchema[]
}

/**
 * Registers the shared schemas, and each Millwork Transformation that the store does not have
 * yet. Takes a store or its schema service. Call it one time, before the first request.
 */
export function registerBiscuitSchemas(
  target: Store | SchemaService,
  options: RegisterOptions = {},
): void {
  const service = ('schema' in target ? target.schema : target) as SchemaService
  const schemas = [...sharedSchemas(options), ...(options.schemas ?? [])]
  service.registerResources(schemas as Parameters<SchemaService['registerResources']>[0])
  // `transformations()` reads the registry of Millwork now, so it has the codecs of the
  // schemas above. A Transformation of the app with the same name stays.
  for (const transformation of transformations()) {
    if (!hasTransformation(service, transformation)) {
      service.registerTransformation(transformation)
    }
  }
}

function hasTransformation(service: SchemaService, transformation: Transformation): boolean {
  if (!isFunction(service.transformation)) return false
  try {
    return Boolean(service.transformation({ type: transformation[Type] } as never))
  } catch {
    // The service throws for a name that it does not have.
    return false
  }
}

/**
 * Gives `null` to each field of the schema that the resource does not have. WarpDrive merges
 * the attributes of a resource into the record, so a field that the record lost in the mirror
 * would keep its last value. The request handler and the sink call it.
 */
export function completeResource<R extends JsonApiResource>(
  service: SchemaService,
  resource: R,
): R {
  if (!service.hasResource({ type: resource.type })) return resource
  const attributes: Record<string, Json> = { ...resource.attributes }
  for (const field of service.fields({ type: resource.type }).values()) {
    if (ATTRIBUTE_KINDS.has(field.kind) && !(field.name in attributes))
      attributes[field.name] = null
  }
  return { ...resource, attributes }
}

const ATTRIBUTE_KINDS: ReadonlySet<string> = new Set([
  'field',
  'attribute',
  'array',
  'object',
  'schema-array',
  'schema-object',
])

// ───────────────────────────── The record types ─────────────────────────────

interface SharedFields<D> {
  readonly id: string
  readonly url?: string
  readonly title?: string
  readonly updatedAt?: D
  /** The connector of the native record. */
  readonly connector: string
  /** The native type, such as `issue`. */
  readonly nativeType: string
  /** The id of the native record in the service. */
  readonly nativeId: string
}

/** A `biscuit-person` record. `D` is the value type of the date codec. */
export interface BiscuitPerson<D = Date> extends SharedFields<D> {
  readonly [Type]: 'biscuit-person'
  readonly name: string
  readonly handle?: string
  readonly email?: string
  readonly avatarUrl?: string
  readonly bot?: boolean
}

/** A `biscuit-message` record. */
export interface BiscuitMessage<D = Date> extends SharedFields<D> {
  readonly [Type]: 'biscuit-message'
  readonly body: string
  readonly author?: RecordRef
  readonly thread?: RecordRef
  readonly sentAt?: D
  /** `null` when the message has no author, or when the store does not have the person. */
  readonly authorRecord: BiscuitPerson<D> | null
  readonly threadRecord: BiscuitThread<D> | BiscuitWorkItem<D> | null
}

/** A `biscuit-thread` record. */
export interface BiscuitThread<D = Date> extends SharedFields<D> {
  readonly [Type]: 'biscuit-thread'
  readonly container?: string
  readonly author?: RecordRef
  readonly startedAt?: D
  readonly resolved?: boolean
  readonly authorRecord: BiscuitPerson<D> | null
}

/** A `biscuit-work-item` record. */
export interface BiscuitWorkItem<D = Date> extends SharedFields<D> {
  readonly [Type]: 'biscuit-work-item'
  readonly title: string
  readonly body?: string
  readonly key?: string
  /** `undefined` for a state that this version does not know. */
  readonly state: WorkItem['state'] | undefined
  readonly stateLabel?: string
  readonly kind: string
  readonly author?: RecordRef
  readonly assignees?: readonly RecordRef[]
  readonly repo?: RecordRef
  readonly labels?: readonly string[]
  readonly createdAt?: D
  readonly closedAt?: D
  readonly authorRecord: BiscuitPerson<D> | null
  readonly assigneeRecords: readonly BiscuitPerson<D>[]
  readonly repoRecord: BiscuitRepo<D> | null
}

/** A `biscuit-repo` record. */
export interface BiscuitRepo<D = Date> extends SharedFields<D> {
  readonly [Type]: 'biscuit-repo'
  readonly name: string
  readonly fullName?: string
  readonly description?: string
  readonly private?: boolean
  readonly defaultBranch?: string
}

/** A `biscuit-event` record. `start`, `end` and `occurrenceId` are text: see `CalendarEvent`. */
export interface BiscuitEvent<D = Date> extends SharedFields<D> {
  readonly [Type]: 'biscuit-event'
  readonly description?: string
  readonly start: string
  readonly end: string
  readonly allDay?: boolean
  readonly timeZone?: string
  /** `undefined` for a status that this version does not know. */
  readonly status: EventStatus | undefined
  readonly transparency: EventTransparency | undefined
  readonly location?: string
  readonly meetingUrl?: string
  readonly organizer?: EventParty
  readonly attendees?: readonly EventAttendee[]
  readonly calendar?: RecordRef
  readonly uid?: string
  readonly recurrence?: EventRecurrence
  readonly series?: RecordRef
  readonly occurrenceId?: string
  /** The main event of the series, for one changed instance. */
  readonly seriesRecord: BiscuitEvent<D> | null
}

/** A `biscuit-link` record. */
export interface BiscuitLink {
  readonly [Type]: 'biscuit-link'
  readonly id: string
  readonly relation: string
  readonly source: string
  readonly from: RecordRef
  readonly to: RecordRef
  /** The id of the shared resource of `from`. */
  readonly fromId: string
  readonly toId: string
}

/** The record type of each shared type. */
export interface BiscuitRecords<D = Date> {
  person: BiscuitPerson<D>
  message: BiscuitMessage<D>
  thread: BiscuitThread<D>
  'work-item': BiscuitWorkItem<D>
  repo: BiscuitRepo<D>
  event: BiscuitEvent<D>
}
