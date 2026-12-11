// The HTTP API of the web process, mocked in the test page with `@harnessed-ts/ember/mock`.
// The addon under test uses the real client of `@biscuit-ts/server/client`. The mock checks
// each request and each answer against the OpenAPI document of the server package.
import { getContext, type TestContext } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { mock, setupMocks, type ApiMock } from '@harnessed-ts/ember/mock'
import openapi from '@biscuit-ts/server/openapi.json'
import type { BiscuitService, ConfigureOptions } from '@biscuit-ts/ember'

export const BASE = '/biscuit'

interface Hooks {
  beforeEach(callback: () => void | Promise<void>): void
  afterEach(callback: () => void | Promise<void>): void
}

export function biscuitService(): BiscuitService {
  return (getContext() as TestContext).owner.lookup('service:biscuit')
}

/**
 * Ends the mocks after each test and configures the `biscuit` service with the base URL of
 * the mocked API before each test.
 */
export function setupApi(hooks: Hooks, options: Partial<ConfigureOptions> = {}): void {
  setupMocks(hooks)
  hooks.beforeEach(() => {
    biscuitService().configure({ baseUrl: BASE, ...options } as ConfigureOptions)
  })
}

/** The API mock of the test. A request under `/biscuit` with no handler fails the test. */
export function api(): ApiMock {
  return mock(ember(), {
    scope: `${BASE}/**`,
    openapi: openapi as never,
  })
}

/** A promise and the function that resolves it, to hold an answer back. */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {}
  const wait = new Promise<void>(resolve => {
    open = resolve
  })
  return { wait, open }
}
