// Written by scripts/extract.ts of @biscuit-ts/slack. Do not edit.

/** The Slack methods with no action, by parity id, and the reason. */
export const skippedMethods: Readonly<Record<string, string>> = {
  "POST /apps.connections.open": "Opens a Socket Mode websocket with an app-level token. Out of scope.",
  "POST /oauth.access": "Legacy OAuth v1 code exchange. It takes the client secret, not a token.",
  "POST /oauth.v2.access": "The OAuth v2 code exchange. The auth flow of the connector calls it. It takes the client secret.",
  "POST /oauth.v2.beginShortTokenRotation": "Token rotation. It takes the client secret. The auth flow owns the tokens.",
  "POST /oauth.v2.completeShortTokenRotation": "Token rotation. It takes the client secret. The auth flow owns the tokens.",
  "POST /oauth.v2.exchange": "Exchanges a legacy token. It takes the client secret.",
  "POST /oauth.v2.user.access": "An OAuth code exchange. It takes the client secret.",
  "POST /openid.connect.token": "Sign in with Slack code exchange. It takes the client secret.",
  "POST /rtm.connect": "Opens a legacy RTM websocket. Biscuit uses the Events API over HTTP.",
  "POST /tooling.tokens.rotate": "Rotates an app configuration token. It takes a refresh token.",
  "POST /users.setPhoto": "Needs a binary multipart upload: the key `image` is a Buffer or a Stream in the SDK.",
}
