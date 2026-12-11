const SIGN_IN =
  'It signs a person in and returns session tokens. A connection already has its token, and a token must not go in a tool result.'
const NEW_SECRET =
  'It returns a new secret and ends the old one. A secret must not go in a tool result. Rotate it in the Linear settings.'

/**
 * The schema operations that have no action on purpose, with the reason.
 * `biscuit.codegen.json` excludes the same list. A test compares the two.
 */
export const skipped: Readonly<Record<string, string>> = {
  'Mutation.emailUserAccountAuthChallenge': SIGN_IN,
  'Mutation.emailTokenUserAccountAuth': SIGN_IN,
  'Mutation.googleUserAccountAuth': SIGN_IN,
  'Mutation.samlTokenUserAccountAuth': SIGN_IN,
  'Mutation.webhookRotateSecret': NEW_SECRET,
  'Mutation.oauthApplicationRotateSecret': NEW_SECRET,
  'Mutation.oauthApplicationRotateWebhookSecret': NEW_SECRET,
}
