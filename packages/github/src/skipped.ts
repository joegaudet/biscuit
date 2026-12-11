const TOKEN_REASON =
  'Returns a new app or installation token. A tool result must not hold a token, and the ' +
  'call needs app-level credentials (a JWT or the client secret), which no connection has.'

const BASIC_REASON =
  'An OAuth app manages the token of a user here. The call needs Basic auth with the client ' +
  'id and the client secret, and the input is an access token. No connection can run it.'

/**
 * The schema operations with no action, by parity id. `codegen/overrides.ts` excludes the
 * same list: a test compares the two.
 */
export const skipped: Readonly<Record<string, string>> = {
  'POST /app/installations/{installation_id}/access_tokens': TOKEN_REASON,
  'POST /applications/{client_id}/token/scoped': TOKEN_REASON,
  'PATCH /applications/{client_id}/token': TOKEN_REASON,
  'POST /applications/{client_id}/token': BASIC_REASON,
  'DELETE /applications/{client_id}/token': BASIC_REASON,
  'DELETE /applications/{client_id}/grant': BASIC_REASON,
}
