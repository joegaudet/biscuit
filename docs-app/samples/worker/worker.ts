// createWorker: options, events and the sync status.
import type { Biscuit } from '@biscuit-ts/core'
import { createWorker } from '@biscuit-ts/worker'

export function start(biscuit: Biscuit) {
  const worker = createWorker(biscuit, {
    concurrency: 4, // pulls at one time in this process
    slicePages: 20, // one turn of a resource reads this many pages at most
    sliceMs: 10_000, // one turn starts no page after this time
    defaultPollSeconds: 300, // for a resource with no `pollSeconds`
    degradedAfter: 3, // failures in a row that make a connection `degraded`
    leaseMs: 60_000, // the time to live of the lease of one turn
    logger: console,
  })

  worker.on('page', event => console.log(event.connectionId, event.resource, event.changes))
  worker.on('rate-limit', event => console.warn('waits until', event.until))
  worker.on('status-change', event => console.log(event.from, '→', event.to))
  worker.on('error', event => console.error(event.code, event.message, event.failures))

  worker.start() // the long-lived loop
  return worker
}

// Any process with the same store can read the status, also the web process.
export async function panelData(biscuit: Biscuit, connectionId: string) {
  const status = await createWorker(biscuit).status(connectionId)
  // The percent is usually not known: most services give no total. Show the counts.
  return {
    status: status.status,
    resources: status.resources.map(row => `${row.resource}: ${row.activity}, ${row.records}`),
    backfill: status.backfill.note,
  }
}
