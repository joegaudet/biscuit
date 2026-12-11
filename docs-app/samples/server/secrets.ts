// Secret sources: the environment, or Till.
import { load } from '@till-ts/node'
import { envSecrets, secretKey, tillSecrets } from '@biscuit-ts/server'

// The key of a secret is <prefix><CONNECTOR>_<NAME>, in upper case.
secretKey('github', 'clientSecret') // 'BISCUIT_GITHUB_CLIENT_SECRET'

// 1. The environment. A missing or empty variable gives `undefined`.
export const fromEnv = envSecrets() // reads process.env
export const fromOtherEnv = envSecrets({ prefix: 'APP_', env: { APP_GITHUB_CLIENT_ID: 'x' } })

// 2. Till. `manifest` is the object that `till gen` writes from your till.yml (till.gen.ts).
// tillSecrets reads the env at each call, so a live change of Till shows at once.
export async function fromTill(manifest: Parameters<typeof load>[0]) {
  const env = await load(manifest)
  return tillSecrets(env)
}
