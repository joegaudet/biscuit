// box.ts: the web process and the worker in one Node program, with one store.
import { createBiscuit, type Connector, type Policy, type SecretSource } from '@biscuit-ts/core'
import { createHandler, type HandlerOptions } from '@biscuit-ts/server'
import { listen } from '@biscuit-ts/server/node'
import { postgresStore, type Db } from '@biscuit-ts/store'
import { createWorker } from '@biscuit-ts/worker'

export interface BoxOptions {
  readonly db: Db
  readonly encryptionKey: string
  readonly connectors: readonly Connector[]
  readonly secrets: SecretSource
  readonly policy: Policy
  readonly publicUrl: string
  readonly authenticate: HandlerOptions['authenticate']
  /** Who can add an `install` connection. With no hook, nobody can. */
  readonly canManageConnections?: HandlerOptions['canManageConnections']
  readonly port?: number
  /** Only a test sets this: it sends each call of a connector to a fake service. */
  readonly fetch?: typeof fetch
}

export async function startBox(options: BoxOptions) {
  const store = postgresStore({ db: options.db, encryptionKey: options.encryptionKey })
  await store.migrate()

  const biscuit = createBiscuit({
    connectors: options.connectors,
    store,
    secrets: options.secrets,
    policy: options.policy,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })

  const handler = createHandler(biscuit, {
    publicUrl: options.publicUrl,
    authenticate: options.authenticate,
    ...(options.canManageConnections ? { canManageConnections: options.canManageConnections } : {}),
  })
  const web = await listen(handler, { port: options.port ?? 3000 })

  const worker = createWorker(biscuit)
  worker.start()

  return {
    biscuit,
    worker,
    /** `http://127.0.0.1:<port>/biscuit` */
    url: `${web.url}${handler.basePath}`,
    async stop() {
      await worker.stop() // waits for each page in flight
      await web.close()
    },
  }
}
