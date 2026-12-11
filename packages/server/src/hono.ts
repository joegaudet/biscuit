// The adapter for Hono. Hono already uses Fetch requests, so the adapter is small.
import { Hono } from 'hono'
import type { BiscuitHandler } from './handler.js'

/**
 * A Hono app for the handler. Mount it at the base path of the handler:
 *
 * ```ts
 * app.route(handler.basePath, honoApp(handler))
 * ```
 */
export function honoApp(handler: BiscuitHandler): Hono {
  const app = new Hono()
  // `c.req.raw` is the request with the full URL and the body that nobody read.
  app.all('*', context => handler(context.req.raw))
  return app
}

/** A Hono route handler: `app.all('/biscuit/*', honoHandler(handler))`. */
export function honoHandler(
  handler: BiscuitHandler,
): (context: { req: { raw: Request } }) => Promise<Response> {
  return context => handler(context.req.raw)
}
