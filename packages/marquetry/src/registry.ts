import { defineRegistry } from '@ember-marquetry/ember'
import { biscuitCatalog } from './catalog.ts'
import {
  BiscuitApproval,
  BiscuitConnectionStatus,
  BiscuitEventCard,
  BiscuitLinkedRecords,
  BiscuitMessageCard,
  BiscuitPersonCard,
  BiscuitRecordCard,
  BiscuitRecordList,
  BiscuitRepoCard,
  BiscuitThreadCard,
  BiscuitWorkItemCard,
} from './components/cards.gts'

/** The component of each entry of `biscuitDefinitions()`, for a registry of your own. */
export const biscuitComponents = {
  BiscuitRecordCard,
  BiscuitPersonCard,
  BiscuitMessageCard,
  BiscuitThreadCard,
  BiscuitWorkItemCard,
  BiscuitRepoCard,
  BiscuitEventCard,
  BiscuitRecordList,
  BiscuitLinkedRecords,
  BiscuitConnectionStatus,
  BiscuitApproval,
}

/**
 * A Glimmer component for each entry of `biscuitCatalog`. Merge it with the registry of your
 * app:
 *
 *   const registry = mergeRegistries(appRegistry, biscuitRegistry)
 */
export const biscuitRegistry = defineRegistry(biscuitCatalog, biscuitComponents)
