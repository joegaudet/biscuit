// The conformance suite as vitest tests. Each connector, built-in or third-party, must pass it.
//
//   import { connectorConformance } from '@biscuit-ts/test-support/conformance'
//   connectorConformance(github, { routes, webhookFixtures, ... })
import type { Connector } from '@biscuit-ts/core'
import { describe, expect, it } from 'vitest'
import { conformanceChecks, formatProblems, type ConformanceOptions } from './checks.js'

export type {
  Check,
  CheckId,
  CheckResult,
  ConformanceOptions,
  Problem,
  SyncCheckOptions,
  WebhookCheckOptions,
  WebhookFixture,
} from './checks.js'
export { conformanceChecks, formatProblems, runConformance } from './checks.js'

/**
 * Registers the suite: one `describe` block with one test for each check. A check that does
 * not apply to the connector shows as skipped. A failure lists each action, resource or fixture
 * at fault, by name.
 */
export function connectorConformance(connector: Connector, options: ConformanceOptions = {}): void {
  describe(`connector conformance: ${String(connector?.id)}`, () => {
    for (const check of conformanceChecks(connector, options)) {
      if (check.skipped !== undefined) {
        it.skip(`${check.id}: ${check.title} (${check.skipped})`, () => undefined)
        continue
      }
      it(`${check.id}: ${check.title}`, async () => {
        const problems = await check.run()
        if (problems.length > 0) {
          expect.fail(
            `${check.id} found ${problems.length} problem(s) in connector "${connector.id}":\n` +
              formatProblems(problems),
          )
        }
      })
    }
  })
}
