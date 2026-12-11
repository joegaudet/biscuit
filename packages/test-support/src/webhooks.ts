// Signs a webhook body the way each service does, so a test can deliver a fixture event.
import { createHmac } from 'node:crypto'
import { isFunction, isString } from '@sindresorhus/is'
import type { WebhookRequest } from '@biscuit-ts/core'

export type WebhookScheme = 'github' | 'slack' | 'linear' | 'notion' | 'benchdog'

export interface SignOptions {
  readonly secret: string
  /** The body. A value that is not a string is sent as `JSON.stringify(value)`. */
  readonly body: unknown
  /** For a scheme with a timestamp. Default: now. */
  readonly timestamp?: Date
}

export interface SignedWebhook {
  /** Lower case header names. */
  readonly headers: Record<string, string>
  readonly rawBody: string
}

/** A custom scheme: returns the signature headers of a raw body. */
export type WebhookSigner = (input: {
  secret: string
  rawBody: string
  timestamp: Date
}) => Record<string, string>

const hex = (secret: string, text: string): string =>
  createHmac('sha256', secret).update(text).digest('hex')

/** What each built-in scheme signs and where the signature goes. */
export const WEBHOOK_SCHEMES: Readonly<
  Record<WebhookScheme, { signatureHeader: string; timestampHeader?: string; sign: WebhookSigner }>
> = {
  // `X-Hub-Signature-256: sha256=<HMAC-SHA256 of the raw body>`
  github: {
    signatureHeader: 'x-hub-signature-256',
    sign: ({ secret, rawBody }) => ({ 'x-hub-signature-256': `sha256=${hex(secret, rawBody)}` }),
  },
  // `X-Slack-Signature: v0=<HMAC of "v0:{ts}:{body}">` and `X-Slack-Request-Timestamp`
  slack: {
    signatureHeader: 'x-slack-signature',
    timestampHeader: 'x-slack-request-timestamp',
    sign: ({ secret, rawBody, timestamp }) => {
      const ts = String(Math.floor(timestamp.getTime() / 1000))
      return {
        'x-slack-request-timestamp': ts,
        'x-slack-signature': `v0=${hex(secret, `v0:${ts}:${rawBody}`)}`,
      }
    },
  },
  // `linear-signature: <hex HMAC-SHA256 of the raw body>`
  linear: {
    signatureHeader: 'linear-signature',
    sign: ({ secret, rawBody }) => ({ 'linear-signature': hex(secret, rawBody) }),
  },
  // `X-Notion-Signature: sha256=<HMAC-SHA256 of the raw body>`
  notion: {
    signatureHeader: 'x-notion-signature',
    sign: ({ secret, rawBody }) => ({ 'x-notion-signature': `sha256=${hex(secret, rawBody)}` }),
  },
  // `x-benchdog-signature: sha256=<HMAC-SHA256 of the raw body>`
  benchdog: {
    signatureHeader: 'x-benchdog-signature',
    sign: ({ secret, rawBody }) => ({ 'x-benchdog-signature': `sha256=${hex(secret, rawBody)}` }),
  },
}

/** Signs a body. Returns the signature headers and the exact body text that was signed. */
export function signWebhook(
  scheme: WebhookScheme | WebhookSigner,
  options: SignOptions,
): SignedWebhook {
  const rawBody = isString(options.body) ? options.body : JSON.stringify(options.body)
  const sign = isFunction(scheme) ? scheme : WEBHOOK_SCHEMES[scheme]?.sign
  if (!sign) throw new Error(`Unknown webhook scheme "${String(scheme)}".`)
  const headers = sign({
    secret: options.secret,
    rawBody,
    timestamp: options.timestamp ?? new Date(),
  })
  return { headers: lowerCaseKeys(headers), rawBody }
}

export function lowerCaseKeys(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  )
}

/** Makes a signed `WebhookRequest`. `headers` are the other headers of the event. */
export function webhookRequest(
  scheme: WebhookScheme | WebhookSigner,
  options: SignOptions & {
    readonly headers?: Readonly<Record<string, string>>
    readonly query?: Readonly<Record<string, string>>
  },
): WebhookRequest {
  const signed = signWebhook(scheme, options)
  return {
    headers: {
      'content-type': 'application/json',
      ...lowerCaseKeys(options.headers ?? {}),
      ...signed.headers,
    },
    rawBody: signed.rawBody,
    query: { ...options.query },
  }
}
