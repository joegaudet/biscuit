// A stand-in for `node:fs` in the browser bundle. `loadFixtures` of @biscuit-ts/test-support
// reads fixture files with it. The guide never calls that function.
const none = (name: string) => (): never => {
  throw new Error(`${name} is not available in the browser`)
}

export const readFileSync = none('fs.readFileSync')
export const readdirSync = none('fs.readdirSync')
export const statSync = none('fs.statSync')
