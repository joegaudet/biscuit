import { afterAll, beforeAll, describe } from 'vitest'
import { storeConformance } from '../src/conformance.js'
import type { Backend } from './support/backends.js'
import { backends, dropSchema, ownerStore, rlsStore } from './support/backends.js'

for (const spec of backends()) {
  describe.skipIf(spec.skip !== undefined)(
    `${spec.name}${spec.skip ? ` (${spec.skip})` : ''}`,
    () => {
      let backend: Backend
      let last: string | undefined

      beforeAll(async () => {
        backend = await spec.open()
      })
      afterAll(async () => {
        if (last !== undefined) await dropSchema(backend, last)
        await backend?.close()
      })

      // Each test gets a store in a new schema. The schema of the test before goes away.
      const fresh = (make: typeof ownerStore) => async () => {
        if (last !== undefined) await dropSchema(backend, last)
        const { store, schema } = await make(backend)
        last = schema
        return store
      }

      storeConformance(`postgresStore on ${spec.name}`, fresh(ownerStore))
      storeConformance(`postgresStore on ${spec.name}, row level security`, fresh(rlsStore))
    },
  )
}
