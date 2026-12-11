// Rotate the encryption key in three steps.
import { pgDb, postgresStore } from '@biscuit-ts/store'
import type pg from 'pg'

export async function rotate(pool: pg.Pool, newKey: string, oldKey: string) {
  // 1. Deploy both keys. New writes use the new key. Old rows still open.
  const store = postgresStore({
    db: pgDb(pool),
    encryptionKey: { current: newKey, previous: [oldKey] },
  })

  // 2. Seal each old row again. The call returns the count.
  const count = await store.reencryptCredentials()

  // 3. When it returns 0, deploy `encryptionKey: newKey` alone.
  return count
}
