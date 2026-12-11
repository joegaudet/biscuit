// Stand-in for `@ember/debug`. `@warp-drive/core` imports `deprecate` and `warn` from it, and
// an Ember app gives the real module. The tests need no ember-source for these two functions.
export const deprecate = (): void => {}
export const warn = (): void => {}
export const assert = (): void => {}
