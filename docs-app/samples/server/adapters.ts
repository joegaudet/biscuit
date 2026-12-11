// One handler, four ways to mount it.
import { createServer } from 'node:http'
import express from 'express'
import { Hono } from 'hono'
import type { BiscuitHandler } from '@biscuit-ts/server'
import { expressMiddleware } from '@biscuit-ts/server/express'
import { honoApp } from '@biscuit-ts/server/hono'
import { listen, nodeListener } from '@biscuit-ts/server/node'

// A function (Vercel, Cloudflare, Deno, Bun): the handler is the `fetch`.
export const asFunction = (handler: BiscuitHandler) => ({ fetch: handler })

// node:http, with no framework.
export async function asNode(handler: BiscuitHandler) {
  createServer(nodeListener(handler)).listen(3000)
  // or: port 0 and 127.0.0.1 by default
  return listen(handler, { port: 3001, hostname: '0.0.0.0' })
}

// Hono.
export function asHono(handler: BiscuitHandler) {
  const app = new Hono()
  app.route(handler.basePath, honoApp(handler))
  return app
}

// Express 4 and 5. Mount Biscuit BEFORE the body parsers: a webhook signature covers the
// exact bytes of the body.
export function asExpress(handler: BiscuitHandler) {
  const app = express()
  app.use(expressMiddleware(handler))
  app.use(express.json())
  return app
}
