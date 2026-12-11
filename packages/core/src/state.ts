import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { isNumber, isPlainObject, isString } from '@sindresorhus/is'
import { BiscuitError } from './errors.js'

/** What the OAuth `state` holds. */
export interface StatePayload {
  readonly tenant: string
  readonly userId?: string
  readonly connector: string
  readonly authIndex: number
  /** The PKCE code verifier. It is encrypted in the token. */
  readonly verifier?: string
  /** Non-secret settings of this one connection. Signed, and readable in the state. */
  readonly settings?: Readonly<Record<string, unknown>>
  /** A random id, to accept the state one time only. */
  readonly nonce: string
  /** Epoch seconds. */
  readonly expiresAt: number
}

function keys(secret: string): { sign: Buffer; encrypt: Buffer } {
  if (!isString(secret) || secret.length < 16) {
    throw new BiscuitError('CONFIG', 'stateSecret is missing or shorter than 16 characters.')
  }
  const derive = (info: string): Buffer =>
    Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), info, 32))
  return {
    sign: derive('biscuit/oauth-state/sign/v1'),
    encrypt: derive('biscuit/oauth-state/enc/v1'),
  }
}

function invalid(): never {
  throw new BiscuitError('INVALID_INPUT', 'The OAuth state is invalid or expired.')
}

/** Makes the signed, expiring `state` of an OAuth flow. The verifier is encrypted (AES-256-GCM). */
export function signState(
  secret: string,
  input: Omit<StatePayload, 'nonce' | 'expiresAt'>,
  now: Date,
  ttlSeconds = 600,
): string {
  const { sign, encrypt } = keys(secret)
  const nonce = randomBytes(12).toString('base64url')
  let sealed: string | undefined
  if (input.verifier !== undefined) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', encrypt, iv)
    cipher.setAAD(Buffer.from(nonce))
    const text = Buffer.concat([cipher.update(input.verifier, 'utf8'), cipher.final()])
    sealed = Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64url')
  }
  const body = Buffer.from(
    JSON.stringify({
      v: 1,
      t: input.tenant,
      u: input.userId,
      c: input.connector,
      a: input.authIndex,
      p: sealed,
      s: input.settings,
      n: nonce,
      e: Math.floor(now.getTime() / 1000) + ttlSeconds,
    }),
  ).toString('base64url')
  const signature = createHmac('sha256', sign).update(body).digest('base64url')
  return `${body}.${signature}`
}

/** Checks the signature and the expiry of a `state`. Throws `BiscuitError('INVALID_INPUT')`. */
export function verifyState(secret: string, state: string | undefined, now: Date): StatePayload {
  const { sign, encrypt } = keys(secret)
  if (!isString(state)) invalid()
  const [body, signature, extra] = state.split('.')
  if (!body || !signature || extra !== undefined) invalid()
  const expected = createHmac('sha256', sign).update(body).digest()
  const given = Buffer.from(signature, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) invalid()

  let raw: unknown
  try {
    raw = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  } catch {
    invalid()
  }
  if (!isPlainObject(raw) || raw.v !== 1) invalid()
  const { t, u, c, a, p, n, e, s } = raw
  if (s !== undefined && !isPlainObject(s)) invalid()
  if (!isString(t) || !isString(c) || !isNumber(a) || !isString(n) || !isNumber(e)) invalid()
  if (u !== undefined && !isString(u)) invalid()
  if (e * 1000 <= now.getTime()) invalid()

  let verifier: string | undefined
  if (p !== undefined) {
    if (!isString(p)) invalid()
    try {
      const sealed = Buffer.from(p, 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', encrypt, sealed.subarray(0, 12))
      decipher.setAAD(Buffer.from(n))
      decipher.setAuthTag(sealed.subarray(12, 28))
      verifier = Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString(
        'utf8',
      )
    } catch {
      invalid()
    }
  }
  return {
    tenant: t,
    ...(u === undefined ? {} : { userId: u }),
    connector: c,
    authIndex: a,
    ...(verifier === undefined ? {} : { verifier }),
    ...(s === undefined ? {} : { settings: s }),
    nonce: n,
    expiresAt: e,
  }
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}
