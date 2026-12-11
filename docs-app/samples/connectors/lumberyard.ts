// The Lumberyard connector. A Lumberyard server is self-hosted: each connection has a base URL.
import type { Biscuit, Caller } from '@biscuit-ts/core'
import { createLumberyard } from '@biscuit-ts/lumberyard'

// A reference cannot read the settings of a connection. So give the app URLs here.
export const lumberyard = createLumberyard({ appUrls: ['https://kb.example.com'] })

export function connect(biscuit: Biscuit, caller: Caller, accessToken: string) {
  // The token comes from `npm run token -- <name>` of the Lumberyard server.
  return biscuit.connections.createWithToken('lumberyard', {
    caller,
    credentials: { accessToken },
    settings: { baseUrl: 'https://kb.example.com', org: 'acme' },
  })
}
