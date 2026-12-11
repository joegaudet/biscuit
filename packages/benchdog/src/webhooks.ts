// The webhook of Benchdog: `webhookSink` (packages/core/src/sinks.ts) posts each new audit
// entry as JSON, with `x-benchdog-signature: sha256=<hex HMAC-SHA256 of the raw body>`.
//
// The scheme has no timestamp and no delivery id. The entry has no account. So:
// - the delivery id is the `hash` of the entry (unique in its hash chain), with the environment;
// - the account comes from the query of the webhook URL: `?account=<host/path of the admin API>`.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { isString } from '@sindresorhus/is'
import { BiscuitError, type WebhookRequest, type WebhookSpec } from '@biscuit-ts/core'
import { auditEntryToRecord, entryChanges, isAuditEntry } from './records.js'

export const SIGNATURE_HEADER = 'x-benchdog-signature'
/** The name of the secret: the `secret` that the host app gives `webhookSink`. */
export const WEBHOOK_SECRET = 'webhookSecret'

function parse(request: WebhookRequest): unknown {
  try {
    return JSON.parse(request.rawBody) as unknown
  } catch {
    return undefined
  }
}

/** Checks `sha256=<hex>` over the raw body in constant time. */
export function verifySignature(
  rawBody: string,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!isString(signature)) return false
  const expected = Buffer.from(
    `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`,
  )
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export const webhooks: WebhookSpec = {
  async verify(request, context) {
    const secret = await context.secret(WEBHOOK_SECRET)
    if (!verifySignature(request.rawBody, request.headers[SIGNATURE_HEADER], secret)) {
      throw new BiscuitError('WEBHOOK_SIGNATURE', 'Benchdog: the webhook signature is not valid.')
    }
  },
  deliveryId(request) {
    const entry = parse(request)
    if (!isAuditEntry(entry) || !isString(entry.hash) || entry.hash === '') return undefined
    return `${entry.environment}:${entry.seq}:${entry.hash}`
  },
  account(request) {
    const account = request.query.account
    return isString(account) && account !== '' ? account : undefined
  },
  async changes(request, context) {
    const entry = parse(request)
    if (!isAuditEntry(entry)) return []
    const dashboardUrl = context.connection.meta.dashboardUrl
    return [
      { op: 'upsert', record: auditEntryToRecord(entry) },
      ...entryChanges(entry, isString(dashboardUrl) ? { dashboardUrl } : {}),
    ]
  },
}
