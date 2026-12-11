import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Change, Json, SyncContext, WebhookRequest, WebhookSpec } from '@biscuit-ts/core'
import { BiscuitError } from '@biscuit-ts/core'
import { isArray, isPlainObject, isString } from '@sindresorhus/is'
import {
  SIGNATURE_HEADER,
  SIGNATURE_VERSION,
  TIMESTAMP_HEADER,
  TIMESTAMP_TOLERANCE_SECONDS,
} from './endpoints.js'
import {
  channelRecord,
  messageChanges,
  messageId,
  messageRecord,
  ref,
  userRecord,
  workspaceOf,
} from './records.js'

type Native = Readonly<Record<string, unknown>>

function header(request: WebhookRequest, name: string): string | undefined {
  const wanted = name.toLowerCase()
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() === wanted) return value
  }
  return undefined
}

function envelope(request: WebhookRequest): Native | undefined {
  try {
    const value: unknown = JSON.parse(request.rawBody)
    return isPlainObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** The signature of a Slack request: `v0=` and the hex HMAC-SHA256 of `v0:<timestamp>:<body>`. */
export function slackSignature(signingSecret: string, timestamp: string, rawBody: string): string {
  const digest = createHmac('sha256', signingSecret)
    .update(`${SIGNATURE_VERSION}:${timestamp}:${rawBody}`)
    .digest('hex')
  return `${SIGNATURE_VERSION}=${digest}`
}

function bad(message: string): never {
  throw new BiscuitError('WEBHOOK_SIGNATURE', message)
}

interface Reaction {
  name: string
  users: string[]
  count: number
}

function reactionsOf(value: unknown): Reaction[] {
  if (!isArray(value)) return []
  return value
    .filter((item): item is Native => isPlainObject(item) && isString(item['name']))
    .map(item => {
      const users = isArray(item['users']) ? item['users'].filter(user => isString(user)) : []
      return {
        name: item['name'] as string,
        users,
        count: Math.max(Number(item['count']) || 0, users.length),
      }
    })
}

/** Adds or removes one reaction of one user in the reaction list of a message. */
export function applyReaction(
  current: unknown,
  change: { name: string; user: string; added: boolean },
): Reaction[] {
  const reactions = reactionsOf(current)
  const found = reactions.find(reaction => reaction.name === change.name)
  if (change.added) {
    if (!found) return [...reactions, { name: change.name, users: [change.user], count: 1 }]
    if (!found.users.includes(change.user)) {
      found.users = [...found.users, change.user]
      found.count += 1
    }
    return reactions
  }
  if (!found) return reactions
  if (found.users.includes(change.user)) {
    found.users = found.users.filter(user => user !== change.user)
    found.count = Math.max(0, found.count - 1)
  }
  return reactions.filter(reaction => reaction.count > 0)
}

async function messageEvent(event: Native, context: SyncContext): Promise<Change[]> {
  const workspace = workspaceOf(context.connection)
  const channel = event['channel']
  if (!isString(channel) || channel === '') return []
  const subtype = event['subtype']

  if (subtype === 'message_deleted') {
    const ts = event['deleted_ts']
    if (!isString(ts) || ts === '') return []
    const id = messageId(channel, ts)
    const changes: Change[] = [
      { op: 'delete', ref: ref('message', id) },
      { op: 'delete', ref: ref('thread', id) },
    ]
    // The thread of a deleted reply has one reply less.
    const previous = isPlainObject(event['previous_message']) ? event['previous_message'] : {}
    const root = previous['thread_ts']
    if (isString(root) && root !== '' && root !== ts) {
      changes.push({ op: 'refetch', ref: ref('thread', messageId(channel, root)) })
    }
    return changes
  }

  if (subtype === 'message_changed' || subtype === 'message_replied') {
    // The new state of the message is in `event.message`.
    const message = event['message']
    return isPlainObject(message) ? messageChanges(message, channel, workspace) : []
  }

  const changes = messageChanges(event, channel, workspace)
  // A reply: the root has a new `reply_count` and `latest_reply`, and the event does not hold it.
  const root = event['thread_ts']
  if (isString(root) && root !== '' && root !== event['ts']) {
    const id = messageId(channel, root)
    changes.push({ op: 'refetch', ref: ref('message', id) })
    changes.push({ op: 'refetch', ref: ref('thread', id) })
  }
  return changes
}

async function reactionEvent(
  event: Native,
  context: SyncContext,
  added: boolean,
): Promise<Change[]> {
  const item = isPlainObject(event['item']) ? event['item'] : {}
  const { channel, ts } = item
  const name = event['reaction']
  const user = event['user']
  // Reactions on files are not mirrored.
  if (item['type'] !== 'message' || !isString(channel) || !isString(ts)) return []
  if (!isString(name) || !isString(user) || channel === '' || ts === '') return []
  const target = ref('message', messageId(channel, ts))
  const existing = await context.record(target)
  if (!existing || !isPlainObject(existing.data)) return [{ op: 'refetch', ref: target }]
  const data = existing.data as Record<string, Json>
  const reactions = applyReaction(data['reactions'], { name, user, added }) as unknown as Json
  const record = messageRecord({ ...data, reactions }, channel, workspaceOf(context.connection))
  return record ? [{ op: 'upsert', record }] : [{ op: 'refetch', ref: target }]
}

async function channelEvent(event: Native, context: SyncContext): Promise<Change[]> {
  const workspace = workspaceOf(context.connection)
  const type = event['type']
  const value = event['channel']
  const id = isPlainObject(value) ? value['id'] : value
  if (!isString(id) || id === '') return []
  const target = ref('channel', id)
  const existing = await context.record(target)
  const known = existing && isPlainObject(existing.data) ? (existing.data as Native) : undefined

  let next: Native | undefined
  if (type === 'channel_created' && isPlainObject(value)) next = { ...known, ...value }
  else if (type === 'channel_rename' && isPlainObject(value) && known) {
    next = { ...known, ...value }
  } else if ((type === 'channel_archive' || type === 'channel_unarchive') && known) {
    next = { ...known, is_archived: type === 'channel_archive' }
  }
  const record = next ? channelRecord(next, workspace) : undefined
  // The event does not hold the whole channel: read it again.
  return record ? [{ op: 'upsert', record }] : [{ op: 'refetch', ref: target }]
}

/** The changes of one Events API event. An event type with no rule gives no change. */
export async function eventChanges(event: Native, context: SyncContext): Promise<Change[]> {
  switch (event['type']) {
    case 'message':
      return messageEvent(event, context)
    case 'reaction_added':
      return reactionEvent(event, context, true)
    case 'reaction_removed':
      return reactionEvent(event, context, false)
    case 'channel_created':
    case 'channel_rename':
    case 'channel_archive':
    case 'channel_unarchive':
      return channelEvent(event, context)
    case 'member_joined_channel': {
      // Membership is not a record. The channel has a new member count: read it again.
      const channel = event['channel']
      return isString(channel) && channel !== ''
        ? [{ op: 'refetch', ref: ref('channel', channel) }]
        : []
    }
    case 'user_change':
    case 'team_join': {
      const user = event['user']
      const record = isPlainObject(user)
        ? userRecord(user, workspaceOf(context.connection))
        : undefined
      return record ? [{ op: 'upsert', record }] : []
    }
    default:
      return []
  }
}

/**
 * The Events API over HTTP. Socket Mode is out of scope.
 * The secret `signingSecret` is the signing secret of the Slack app of the host.
 */
export function slackWebhooks(options: { now?: () => Date } = {}): WebhookSpec {
  const now = options.now ?? (() => new Date())
  return {
    async verify(request, context) {
      const signature = header(request, SIGNATURE_HEADER)
      const timestamp = header(request, TIMESTAMP_HEADER)
      if (!signature || !timestamp) bad('The Slack signature headers are missing.')
      const sent = Number(timestamp)
      if (!/^\d+$/.test(timestamp) || !Number.isFinite(sent)) bad('The timestamp is not valid.')
      // An old request can be a replay.
      if (Math.abs(now().getTime() / 1000 - sent) > TIMESTAMP_TOLERANCE_SECONDS) {
        bad('The Slack request is too old.')
      }
      const secret = await context.secret('signingSecret')
      const expected = Buffer.from(slackSignature(secret, timestamp, request.rawBody))
      const given = Buffer.from(signature)
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        bad('The Slack signature does not match.')
      }
      const body = envelope(request)
      if (body?.['type'] === 'url_verification' && isString(body['challenge'])) {
        return { response: { status: 200, body: body['challenge'], contentType: 'text/plain' } }
      }
      return undefined
    },

    deliveryId(request) {
      const id = envelope(request)?.['event_id']
      return isString(id) && id !== '' ? id : undefined
    },

    account(request) {
      const body = envelope(request)
      if (!body) return undefined
      // An org-wide install is one connection for the whole organization: its account is the
      // enterprise id. Each other install is a connection of one team.
      const first = isArray(body['authorizations']) ? body['authorizations'][0] : undefined
      const org = isPlainObject(first) && first['is_enterprise_install'] === true
      const enterprise = body['enterprise_id']
      if (org && isString(enterprise) && enterprise !== '') return enterprise
      const team = body['team_id']
      return isString(team) && team !== '' ? team : undefined
    },

    async changes(request, context) {
      const body = envelope(request)
      if (body?.['type'] !== 'event_callback' || !isPlainObject(body['event'])) return []
      return eventChanges(body['event'], context)
    },
  }
}
