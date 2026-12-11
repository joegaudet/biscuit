// Put a live change in the WarpDrive cache. Use these functions, not a plain `store.push`.
import { applyRemove, applyUpsert } from '@biscuit-ts/millwork'
import type { StoredRecord } from '@biscuit-ts/core'
import type { Store } from '@warp-drive/core'

export function recordChanged(store: Store, record: StoredRecord) {
  // Each open record shows the new values. A record with `deleted: true` goes out.
  applyUpsert(store, record)
}

export function recordRemoved(store: Store) {
  applyRemove(store, { connector: 'linear', type: 'issue', id: 'ENG-42' })
}
