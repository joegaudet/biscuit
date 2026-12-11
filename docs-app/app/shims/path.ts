// A stand-in for `node:path` in the browser bundle. Only `loadFixtures` of
// @biscuit-ts/test-support uses it, and the guide never calls that function.
export const sep = '/'
export const join = (...parts: string[]): string => parts.join('/')
export const relative = (_from: string, to: string): string => to
