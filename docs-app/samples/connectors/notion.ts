// The webhook route of the host app: keep the verification token that Notion sends one time.
import type { Biscuit, WebhookRequest } from '@biscuit-ts/core'
import { verificationTokenOf } from '@biscuit-ts/notion'

export async function notionWebhook(
  biscuit: Biscuit,
  request: WebhookRequest,
  writeSecret: (name: string, value: string) => Promise<void>, // your secret store
) {
  const token = verificationTokenOf(request.rawBody)
  // Do not log the token.
  if (token) await writeSecret('biscuit/notion/webhookVerificationToken', token)
  return biscuit.webhook('notion', request)
}
