// worker.ts: the worker process. It fills the mirror and keeps it current.
import { createWorker } from '@biscuit-ts/worker'
import { biscuit, pool } from './shared.ts'

// No `tenants`: the Postgres store lists each connection that is not removed.
const worker = createWorker(biscuit, { logger: console })
worker.on('error', event => console.error('sync error', event.code, event.message))
worker.start()

const shutdown = async (): Promise<void> => {
  await worker.stop() // waits for each page in flight and for its cursor
  await pool.end()
}
process.once('SIGTERM', () => void shutdown())
process.once('SIGINT', () => void shutdown())
