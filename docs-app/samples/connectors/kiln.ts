// Kiln next to GitHub. Kiln reads GitHub, so its connection holds GitHub credentials.
import {
  createBiscuit,
  type Caller,
  type Policy,
  type SecretSource,
  type Store,
} from '@biscuit-ts/core'
import { github } from '@biscuit-ts/github'
import { kiln } from '@biscuit-ts/kiln'

export async function stacksOf(
  store: Store,
  policy: Policy,
  readSecret: (path: string) => Promise<string | undefined>, // your secret store
  caller: Caller,
  pastedToken: string,
) {
  // One GitHub App serves both connectors: give `kiln` the secrets of `github`.
  const secrets: SecretSource = (connector, name) =>
    readSecret(`biscuit/${connector === 'kiln' ? 'github' : connector}/${name}`)

  const biscuit = createBiscuit({ connectors: [github, kiln], store, secrets, policy })

  // The second connection to GitHub: the one of `kiln`.
  await biscuit.connections.createWithToken('kiln', {
    caller,
    credentials: { accessToken: pastedToken },
  })
  return biscuit.run('kiln.stacks.list', { links: true }, caller)
}
