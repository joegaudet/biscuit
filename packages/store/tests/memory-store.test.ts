import { memoryStore } from '@biscuit-ts/core'
import { storeConformance } from '../src/conformance.js'

// The memory store of core follows the same contract as the Postgres store. This run keeps the
// two from drifting apart. It skips nothing.
storeConformance('memoryStore', () => memoryStore())
