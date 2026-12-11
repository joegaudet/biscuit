// The cron variant, for a host with no long-lived process.
import type { Biscuit } from '@biscuit-ts/core'
import { createWorker } from '@biscuit-ts/worker'

export function cronHandler(biscuit: Biscuit) {
  const worker = createWorker(biscuit)
  // Call this from a scheduled function. Give it less time than the function has.
  return async function cron(): Promise<Response> {
    const summary = await worker.runOnce({ budgetMs: 50_000 })
    // { passes, runs, pages, changes, errors, rateLimited, skipped, due, budgetExhausted, nextRunAt }
    return Response.json(summary)
  }
}
