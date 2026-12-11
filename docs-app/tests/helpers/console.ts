// Fails a test when the page writes an error to the console.
interface Hooks {
  beforeEach(fn: () => void): void
  afterEach(fn: (assert: Assert) => void): void
}

export function setupNoConsoleErrors(hooks: Hooks): void {
  let errors: string[] = []
  let original: typeof console.error

  hooks.beforeEach(function () {
    errors = []
    original = console.error
    console.error = (...args: unknown[]) => {
      errors.push(args.map(String).join(' '))
      original.apply(console, args)
    }
  })

  hooks.afterEach(function (assert) {
    console.error = original
    assert.deepEqual(errors, [], 'the page wrote no console error')
  })
}
