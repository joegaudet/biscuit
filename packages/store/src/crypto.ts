// The token store seals each `Credentials` object with AES-256-GCM.
//
// Sealed bytes: version (1) | key id (8) | nonce (12) | ciphertext (n) | tag (16).
// The key id is the start of a SHA-256 of the key, so it says which key sealed the row and says
// nothing about the key. The nonce is random for each write. The optional `aad` binds the bytes
// to one row: the store uses the tenant and the connection id, so sealed bytes that are copied
// to another connection do not open.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type { Credentials } from '@biscuit-ts/core'
import { isString } from '@sindresorhus/is'
import { StoreError } from './errors.js'

const VERSION = 1
const KEY_ID_BYTES = 8
const NONCE_BYTES = 12
const TAG_BYTES = 16
const HEADER_BYTES = 1 + KEY_ID_BYTES + NONCE_BYTES

/** One key, or the current key and the earlier keys that old rows can still use. */
export type EncryptionKeyInput =
  string | { readonly current: string; readonly previous?: readonly string[] }

interface Key {
  readonly id: Buffer
  readonly bytes: Buffer
}

/** The parsed keys. Make it with `encryptionKeys`. It holds key bytes: never log it. */
export interface EncryptionKeys {
  /** The id (hex) of the key that seals new rows. */
  readonly currentKeyId: string
  /** @internal */
  readonly keys: readonly Key[]
}

function decodeKey(text: string): Buffer {
  const value = text.trim()
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex')
  // 32 bytes are 43 base64 characters, plus one `=` with padding. base64url is fine too.
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) {
    const bytes = Buffer.from(value.replaceAll('-', '+').replaceAll('_', '/'), 'base64')
    if (bytes.length === 32) return bytes
  }
  throw new StoreError(
    'ENCRYPTION_KEY',
    'The encryption key must be 32 random bytes, as base64 (44 characters) or hex (64 characters).',
  )
}

/** A key from a keyboard or a pattern, not from a random source. */
function isWeak(bytes: Buffer): boolean {
  // 32 random bytes have about 30 distinct values. Under 12 does not happen by chance.
  if (new Set(bytes).size < 12) return true
  // A constant step between bytes: 00 01 02 ... or ff fe fd ...
  const step = (bytes[1]! - bytes[0]! + 256) % 256
  return bytes.every(
    (byte, index) => index === 0 || (byte - bytes[index - 1]! + 256) % 256 === step,
  )
}

function parseKey(text: unknown): Key {
  if (!isString(text) || text.trim() === '')
    throw new StoreError('ENCRYPTION_KEY', 'The store needs an encryption key.')
  const bytes = decodeKey(text)
  if (isWeak(bytes))
    throw new StoreError(
      'ENCRYPTION_KEY',
      'The encryption key is weak. Make one with `openssl rand -base64 32`.',
    )
  const id = createHash('sha256')
    .update('biscuit-store-key-id:')
    .update(bytes)
    .digest()
    .subarray(0, KEY_ID_BYTES)
  return { id, bytes }
}

/** Parses and checks the keys. Throws `StoreError('ENCRYPTION_KEY')` for a short or weak key. */
export function encryptionKeys(input: EncryptionKeyInput): EncryptionKeys {
  const texts = isString(input) ? [input] : [input?.current, ...(input?.previous ?? [])]
  const keys = texts.map(parseKey)
  return { currentKeyId: keys[0]!.id.toString('hex'), keys }
}

/** `true` for the result of `encryptionKeys`. */
function isKeys(input: EncryptionKeyInput | EncryptionKeys): input is EncryptionKeys {
  return !isString(input) && 'keys' in input
}

const toKeys = (input: EncryptionKeyInput | EncryptionKeys): EncryptionKeys =>
  isKeys(input) ? input : encryptionKeys(input)

/** The id (hex) of the key that sealed these bytes. */
export function sealedKeyId(sealed: Uint8Array): string {
  if (sealed.length < HEADER_BYTES + TAG_BYTES || sealed[0] !== VERSION)
    throw new StoreError('CREDENTIALS_SEALED', 'The sealed credentials have an unknown format.')
  return Buffer.from(sealed.subarray(1, 1 + KEY_ID_BYTES)).toString('hex')
}

/** Seals credentials with the current key. Each call uses a new random nonce. */
export function sealCredentials(
  credentials: Credentials,
  key: EncryptionKeyInput | EncryptionKeys,
  aad?: string,
): Buffer {
  const current = toKeys(key).keys[0]!
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', current.bytes, nonce)
  const header = Buffer.concat([Buffer.from([VERSION]), current.id, nonce])
  // The header is authenticated too, so a changed key id or version does not open.
  cipher.setAAD(Buffer.concat([header, Buffer.from(aad ?? '', 'utf8')]))
  const body = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()])
  return Buffer.concat([header, body, cipher.getAuthTag()])
}

/**
 * Opens sealed credentials with the key that sealed them (the current key or an earlier one).
 * Throws `StoreError('CREDENTIALS_SEALED')` for a wrong key, a wrong `aad` or changed bytes.
 */
export function openCredentials(
  sealed: Uint8Array,
  key: EncryptionKeyInput | EncryptionKeys,
  aad?: string,
): Credentials {
  const id = sealedKeyId(sealed)
  const found = toKeys(key).keys.find(candidate => candidate.id.toString('hex') === id)
  if (!found)
    throw new StoreError(
      'CREDENTIALS_SEALED',
      `No encryption key with the id ${id}. Add the earlier key to \`previous\`.`,
    )
  const bytes = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength)
  const header = bytes.subarray(0, HEADER_BYTES)
  const decipher = createDecipheriv('aes-256-gcm', found.bytes, header.subarray(1 + KEY_ID_BYTES))
  decipher.setAAD(Buffer.concat([header, Buffer.from(aad ?? '', 'utf8')]))
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES))
  try {
    const text = Buffer.concat([
      decipher.update(bytes.subarray(HEADER_BYTES, bytes.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8')
    return JSON.parse(text) as Credentials
  } catch {
    // No cause: the error of the cipher has nothing of use, and plaintext must not leak.
    throw new StoreError(
      'CREDENTIALS_SEALED',
      'The sealed credentials did not open. The bytes changed or belong to another row.',
    )
  }
}
