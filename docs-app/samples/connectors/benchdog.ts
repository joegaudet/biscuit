// The Benchdog connector. Benchdog is a library in a host app, so each setting is a URL of yours.
import {
  createBiscuit,
  type Caller,
  type Policy,
  type SecretSource,
  type Store,
} from '@biscuit-ts/core'
import { createBenchdog } from '@biscuit-ts/benchdog'

export async function connect(
  store: Store,
  secrets: SecretSource,
  policy: Policy,
  admin: Caller,
  tokenThatTheHostAppAccepts: string,
) {
  const biscuit = createBiscuit({
    // `dashboardUrls` lets the link pass find a flag URL in the text of other records.
    connectors: [createBenchdog({ dashboardUrls: ['https://app.example.com/benchdog'] })],
    settings: {
      benchdog: {
        baseUrl: 'https://app.example.com/benchdog/api',
        dashboardUrl: 'https://app.example.com/benchdog',
      },
    },
    store,
    secrets,
    policy,
  })
  // Biscuit cannot make this token. The `authenticate` hook of your Benchdog mount accepts it.
  await biscuit.connections.createWithToken('benchdog', {
    caller: admin,
    credentials: { accessToken: tokenThatTheHostAppAccepts },
  })
  return biscuit
}
