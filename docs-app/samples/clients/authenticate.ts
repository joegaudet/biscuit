// The Node web process: check the caller token of the Rails or the Django client.
import type { Biscuit } from '@biscuit-ts/core'
import { createHandler } from '@biscuit-ts/server'
import { jwtVerify } from 'jose'

const secret = new TextEncoder().encode(process.env.BISCUIT_CLIENT_SECRET)
export function clientHandler(biscuit: Biscuit) {
  return createHandler(biscuit, {
    publicUrl: 'https://app.example.com',
    authenticate: async request => {
      const header = request.headers.get('authorization') ?? ''
      if (!header.startsWith('Bearer ')) return null
      try {
        const { payload } = await jwtVerify(header.slice(7), secret, {
          algorithms: ['HS256'],
          audience: 'biscuit',
          maxTokenAge: '5 minutes',
          requiredClaims: ['exp', 'iat', 'tenant'],
        })
        const tenant = payload['tenant']
        if (typeof tenant !== 'string' || tenant === '') return null
        return { tenant, ...(payload.sub ? { userId: payload.sub } : {}) }
      } catch {
        return null // a bad token gives a 401
      }
    },
  })
}
