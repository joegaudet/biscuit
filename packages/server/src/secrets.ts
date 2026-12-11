// Secret sources for `createBiscuit({ secrets })`: the env vars, or a loaded Till env.
import type { SecretSource } from '@biscuit-ts/core'
import is from '@sindresorhus/is'

export interface SecretKeyOptions {
  /** Default `BISCUIT_`. */
  readonly prefix?: string
}

/**
 * The key of a secret: `('github', 'clientSecret')` → `BISCUIT_GITHUB_CLIENT_SECRET`.
 * Each capital letter starts a new word. Each other character becomes `_`.
 */
export function secretKey(connector: string, name: string, prefix = 'BISCUIT_'): string {
  const words = (text: string): string =>
    text
      .replaceAll(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replaceAll(/[^A-Za-z0-9]+/g, '_')
      .toUpperCase()
  return `${prefix}${words(connector)}_${words(name)}`
}

function textOf(value: unknown): string | undefined {
  if (is.string(value)) return value === '' ? undefined : value
  if (is.number(value) || is.boolean(value) || is.bigint(value)) return String(value)
  if (is.urlInstance(value)) return value.toString()
  return undefined
}

export interface EnvSecretsOptions extends SecretKeyOptions {
  /** Default: `process.env`, read at each call. */
  readonly env?: Readonly<Record<string, string | undefined>>
}

/** Reads each secret from an env var. A missing or empty var gives `undefined`. */
export function envSecrets(options: EnvSecretsOptions = {}): SecretSource {
  return async (connector, name) => {
    const env =
      options.env ??
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ??
      {}
    return textOf(env[secretKey(connector, name, options.prefix)])
  }
}

/**
 * Reads each secret from a loaded Till env: `tillSecrets(await load(manifest))`.
 * The key names are the same as for `envSecrets`. Each call reads the property again, so a live
 * change of Till shows at once. This module does not import `@till-ts/node`.
 */
export function tillSecrets(env: object, options: SecretKeyOptions = {}): SecretSource {
  return async (connector, name) => {
    const key = secretKey(connector, name, options.prefix)
    return textOf(Reflect.get(env, key))
  }
}
