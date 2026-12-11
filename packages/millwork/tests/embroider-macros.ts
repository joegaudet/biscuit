// Stand-in for `@embroider/macros`. The babel of an Ember app compiles these calls away, and
// vitest has no such step. Copied from the tests of `@millwork-ts/warp-drive`, with one change:
// `DEBUG` is on, so WarpDrive runs its development checks (links mode, field names) here.
// Each deprecation and each debug log is off.
const off = new Proxy({}, { get: () => false })

export const macroCondition = (condition: boolean) => condition
export const dependencySatisfies = () => false
export const isDevelopingApp = () => false
export const importSync = (name: string) => {
  throw new Error(`importSync('${name}') has no stand-in in the vitest macros`)
}
export const getGlobalConfig = () => ({
  WarpDrive: {
    env: { DEBUG: true, TESTING: true, PRODUCTION: false },
    debug: off,
    activeLogging: off,
    deprecations: off,
    features: off,
    polyfillUUID: false,
  },
})
