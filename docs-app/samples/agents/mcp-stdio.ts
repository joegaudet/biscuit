// MCP over stdio, for a local client. The process serves one caller.
import { createBiscuit, memoryStore } from '@biscuit-ts/core'
import { github } from '@biscuit-ts/github'
import { serveStdio } from '@biscuit-ts/mcp'
import { envSecrets } from '@biscuit-ts/server'

const biscuit = createBiscuit({
  connectors: [github],
  store: memoryStore(),
  secrets: envSecrets(),
  // A local tool of one developer: reads run, each write asks. Nobody can approve here,
  // so a write stays pending. Add your own approve path, or answer `run` for what you trust.
  policy: { approveWrite: () => ({ decision: 'ask' }), filterQuery: () => ({}) },
})

const caller = { tenant: 'dev', userId: 'me' }
await biscuit.connections.createWithToken('github', {
  caller,
  credentials: { accessToken: process.env.GITHUB_TOKEN! },
})

// Write logs to stderr: stdout carries the protocol.
await serveStdio(biscuit, { caller })
