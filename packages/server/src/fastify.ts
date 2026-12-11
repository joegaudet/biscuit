// The adapter for Fastify 4 and 5: a plugin.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import is from '@sindresorhus/is'
import type { BiscuitHandler } from './handler.js'
import { toFetchRequest } from './node.js'

/**
 * A Fastify plugin for the handler. Register it with no `prefix`: the routes are at the base
 * path of the handler.
 *
 * ```ts
 * await app.register(fastifyPlugin(handler))
 * ```
 *
 * In the plugin, each body stays a `Buffer`: a signature covers the exact bytes. The parsers of
 * the rest of the app do not change, because a Fastify plugin has its own scope.
 */
export function fastifyPlugin(
  handler: BiscuitHandler,
): (instance: FastifyInstance) => Promise<void> {
  return async instance => {
    instance.removeAllContentTypeParsers()
    instance.addContentTypeParser(
      '*',
      { parseAs: 'buffer', bodyLimit: handler.maxBodyBytes },
      (_request, body, done) => {
        done(null, body)
      },
    )
    const route = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
      const body = is.buffer(request.body) ? request.body : undefined
      const response = await handler(toFetchRequest(request.raw, body))
      reply.code(response.status)
      const cookies = response.headers.getSetCookie()
      response.headers.forEach((value, name) => {
        if (name !== 'set-cookie') reply.header(name, value)
      })
      if (cookies.length > 0) reply.header('set-cookie', cookies)
      return reply.send(Buffer.from(await response.arrayBuffer()))
    }
    const methods = ['GET', 'POST', 'DELETE', 'OPTIONS', 'PUT', 'PATCH']
    instance.route({ method: methods, url: handler.basePath || '/', handler: route })
    instance.route({ method: methods, url: `${handler.basePath}/*`, handler: route })
  }
}
