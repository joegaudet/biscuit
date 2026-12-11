// app/services/store.ts: a WarpDrive store that reads the mirror through the Biscuit client.
import { createClient } from '@biscuit-ts/server/client'
import { biscuitHandler, sharedSchemas } from '@biscuit-ts/millwork'
import { transformations } from '@millwork-ts/warp-drive'
import { useRecommendedStore } from '@warp-drive/core'
import { JSONAPICache } from '@warp-drive/json-api'

const client = createClient({ baseUrl: '/biscuit' })

// Make the schemas first: `transformations()` reads the codecs that they register.
const schemas = sharedSchemas()

export default useRecommendedStore({
  cache: JSONAPICache,
  // Put the handler before `Fetch`. It answers only `biscuit:` URLs.
  handlers: [biscuitHandler(client)],
  schemas,
  transformations: transformations(),
})
