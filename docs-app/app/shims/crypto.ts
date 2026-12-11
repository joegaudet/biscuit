// A stand-in for `node:crypto` in the browser bundle.
//
// Real, from Web Crypto: `randomUUID` and `randomBytes`. The runtime uses them for the ids of
// connections and approvals.
//
// Not here: HMAC, hashes, ciphers and HKDF. Node gives them as synchronous functions, and Web
// Crypto has only async ones. The runtime needs them for the OAuth `state`, for webhook
// signatures and for the person rules. The in-page demo uses none of those: it connects with a
// token and it has no person rule. A call throws, so a gap cannot pass without notice.
const none = (name: string) => (): never => {
  throw new Error(`crypto.${name} is not available in the in-page demo`)
}

export const randomUUID = (): string => globalThis.crypto.randomUUID()

export function randomBytes(size: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(size))
}

export const createHash = none('createHash')
export const createHmac = none('createHmac')
export const timingSafeEqual = none('timingSafeEqual')
export const createCipheriv = none('createCipheriv')
export const createDecipheriv = none('createDecipheriv')
export const hkdfSync = none('hkdfSync')
export const createPrivateKey = none('createPrivateKey')
export const createSign = none('createSign')
