// In the browser: connect an account with the typed client.
import { createClient } from '@biscuit-ts/server/client'

const client = createClient({ baseUrl: '/biscuit', credentials: 'include' })

// OAuth: the answer holds the URL of the service. The web process sets the state cookie.
export async function connectGithub(): Promise<void> {
  const { url } = await client.connections.start('github', { kind: 'user' })
  location.assign(url)
}

// A pasted token: for a connector with a token spec. No answer repeats the token.
export async function connectSlackBot(token: string): Promise<string> {
  const connection = await client.connections.createWithToken('slack', { token, kind: 'install' })
  return connection.id
}
