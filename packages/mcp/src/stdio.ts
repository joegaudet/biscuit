import type { Readable, Writable } from 'node:stream'
import type { Biscuit } from '@biscuit-ts/core'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMcpServer, type McpServerOptions } from './server.js'

export interface ServeStdioOptions extends McpServerOptions {
  /** Default `process.stdin`. */
  readonly stdin?: Readable
  /** Default `process.stdout`. Write logs to stderr: stdout carries the protocol. */
  readonly stdout?: Writable
}

/**
 * Serves the tools on stdin and stdout, for a local client. The process serves one caller.
 * Returns the server. Call `close()` on it to stop.
 */
export async function serveStdio(biscuit: Biscuit, options: ServeStdioOptions): Promise<McpServer> {
  const { stdin, stdout, ...serverOptions } = options
  const server = createMcpServer(biscuit, serverOptions)
  await server.connect(new StdioServerTransport(stdin, stdout))
  return server
}
