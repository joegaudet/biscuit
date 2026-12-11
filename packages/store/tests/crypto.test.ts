import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  StoreError,
  encryptionKeys,
  openCredentials,
  sealCredentials,
  sealedKeyId,
} from '../src/index.js'

const key = () => randomBytes(32).toString('base64')
const credentials = {
  accessToken: 'access-token-plain',
  refreshToken: 'refresh-token-plain',
  expiresAt: '2026-01-01T00:00:00.000Z',
  extra: { signing: 'signing-secret-plain' },
}
const code = (work: () => unknown): string | undefined => {
  try {
    work()
  } catch (error) {
    return error instanceof StoreError ? error.code : `other: ${String(error)}`
  }
  return undefined
}

describe('sealCredentials and openCredentials', () => {
  it('opens what it sealed', () => {
    const k = key()
    expect(openCredentials(sealCredentials(credentials, k), k)).toEqual(credentials)
    expect(openCredentials(sealCredentials(credentials, k, 'row-1'), k, 'row-1')).toEqual(
      credentials,
    )
  })

  it('takes a key as base64, base64url or hex', () => {
    const bytes = randomBytes(32)
    const sealed = sealCredentials(credentials, bytes.toString('hex'))
    expect(openCredentials(sealed, bytes.toString('base64'))).toEqual(credentials)
    expect(openCredentials(sealed, bytes.toString('base64url'))).toEqual(credentials)
    expect(openCredentials(sealed, bytes.toString('hex').toUpperCase())).toEqual(credentials)
  })

  it('holds no plaintext, and uses a new nonce for each write', () => {
    const k = key()
    const one = sealCredentials(credentials, k)
    const two = sealCredentials(credentials, k)
    expect(one.equals(two)).toBe(false)
    // version (1) + key id (8) + nonce (12)
    expect(one.subarray(9, 21).equals(two.subarray(9, 21))).toBe(false)
    for (const sealed of [one, two]) {
      const text = sealed.toString('latin1')
      for (const secret of ['access-token-plain', 'refresh-token-plain', 'signing-secret-plain'])
        expect(text).not.toContain(secret)
      expect(text).not.toContain('accessToken')
    }
  })

  it('refuses bytes that changed, at each position', () => {
    const k = key()
    const sealed = sealCredentials(credentials, k)
    for (let index = 0; index < sealed.length; index++) {
      const changed = Buffer.from(sealed)
      changed[index] = changed[index]! ^ 0x01
      expect(code(() => openCredentials(changed, k))).toBe('CREDENTIALS_SEALED')
    }
    expect(code(() => openCredentials(sealed.subarray(0, sealed.length - 1), k))).toBe(
      'CREDENTIALS_SEALED',
    )
    expect(code(() => openCredentials(Buffer.alloc(0), k))).toBe('CREDENTIALS_SEALED')
    expect(code(() => openCredentials(Buffer.alloc(64), k))).toBe('CREDENTIALS_SEALED')
  })

  it('refuses a wrong key and a wrong row', () => {
    const k = key()
    const sealed = sealCredentials(credentials, k, 'row-1')
    expect(code(() => openCredentials(sealed, key(), 'row-1'))).toBe('CREDENTIALS_SEALED')
    expect(code(() => openCredentials(sealed, k, 'row-2'))).toBe('CREDENTIALS_SEALED')
    expect(code(() => openCredentials(sealed, k))).toBe('CREDENTIALS_SEALED')
  })

  it('does not put a secret or a key in an error', () => {
    const k = key()
    const sealed = sealCredentials(credentials, k)
    sealed[sealed.length - 1] = sealed[sealed.length - 1]! ^ 0xff
    try {
      openCredentials(sealed, k)
      expect.unreachable()
    } catch (error) {
      const text = `${String(error)} ${JSON.stringify(error)} ${String((error as Error).cause)}`
      expect(text).not.toContain('access-token-plain')
      expect(text).not.toContain(k)
    }
    const weak = 'a'.repeat(64)
    try {
      encryptionKeys(weak)
      expect.unreachable()
    } catch (error) {
      expect(String(error)).not.toContain(weak)
    }
  })

  it('rotates: seals with the current key, opens with an earlier key', () => {
    const old = key()
    const next = key()
    const sealedOld = sealCredentials(credentials, old)
    const ring = { current: next, previous: [old] }
    expect(openCredentials(sealedOld, ring)).toEqual(credentials)
    const sealedNew = sealCredentials(credentials, ring)
    expect(sealedKeyId(sealedNew)).toBe(encryptionKeys(next).currentKeyId)
    expect(sealedKeyId(sealedOld)).toBe(encryptionKeys(old).currentKeyId)
    expect(sealedKeyId(sealedNew)).not.toBe(sealedKeyId(sealedOld))
    expect(openCredentials(sealedNew, next)).toEqual(credentials)
    // Without the earlier key, the old row does not open, and the error names the key id only.
    expect(code(() => openCredentials(sealedOld, next))).toBe('CREDENTIALS_SEALED')
  })
})

describe('encryptionKeys', () => {
  it.each([
    ['empty', ''],
    ['a short hex key', 'abcdef0123456789'],
    ['a 16 byte base64 key', randomBytes(16).toString('base64')],
    ['a 33 byte base64 key', randomBytes(33).toString('base64')],
    ['a passphrase', 'correct horse battery staple'],
    ['one byte 32 times', '00'.repeat(32)],
    [
      'a counting key',
      Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString('hex'),
    ],
    ['a short pattern', '0123456789abcdef'.repeat(4)],
    [
      'a keyboard key in base64',
      Buffer.from('abcdabcdabcdabcdabcdabcdabcdabcd').toString('base64'),
    ],
  ])('refuses %s', (_name, value) => {
    expect(code(() => encryptionKeys(value))).toBe('ENCRYPTION_KEY')
  })

  it('refuses a missing key and a weak earlier key', () => {
    expect(code(() => encryptionKeys(undefined as never))).toBe('ENCRYPTION_KEY')
    expect(code(() => encryptionKeys({ current: key(), previous: ['00'.repeat(32)] }))).toBe(
      'ENCRYPTION_KEY',
    )
  })

  it('takes a random key', () => {
    for (let round = 0; round < 200; round++) expect(() => encryptionKeys(key())).not.toThrow()
  })
})
