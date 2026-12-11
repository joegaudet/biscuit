// Read shared records, one record and its links through the store.
import { findRecord, linksOf, queryRecords, type BiscuitWorkItem } from '@biscuit-ts/millwork'
import type { Store } from '@warp-drive/core'

export async function openWork(store: Store) {
  const { content } = await store.request(
    queryRecords<BiscuitWorkItem>({ type: 'work-item', shared: true }, { include: true }),
  )
  const item = content.data[0]
  if (!item) return undefined

  const summary = {
    title: item.title, // 'Fix login'
    state: item.state, // 'open' | 'in-progress' | 'done' | 'cancelled'
    createdAt: item.createdAt, // a frozen Date
    author: item.authorRecord?.name, // the person, loaded by `include: true`
  }

  const ref = { connector: 'linear', type: 'issue', id: 'ENG-42' }
  await store.request(findRecord<BiscuitWorkItem>(ref))
  await store.request(linksOf(ref))

  return summary
}
