# @biscuit-ts/mcp

Serves the tools of [`@biscuit-ts/tools`](../tools/README.md) as an MCP server.

- An MCP client lists the same tools: the same names, descriptions and input schemas.
- Each tool has the MCP annotations of its risk label.
- A Fetch handler serves Streamable HTTP with no session. A stdio server is for local use.

It uses the official `@modelcontextprotocol/sdk`. Node 22.12 or later. ESM only.

## `createMcpServer`

```ts
function createMcpServer(biscuit: Biscuit, options: McpServerOptions): McpServer

interface McpServerOptions extends CreateToolsOptions {
  // from createTools: caller (required), actions, discovery, mirror, maxResultBytes, redactSecrets
  name?: string // default 'biscuit'
  version?: string // default '0.0.0'
  instructions?: string
  tools?: readonly BiscuitTool[] // tools from createTools, to use them again
}
```

It returns an `McpServer` of the SDK. Connect it to any transport of the SDK. One server
serves one caller.

```ts
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

const server = createMcpServer(biscuit, { caller, actions: ['github.issues.*'] })
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
await server.connect(serverSide)
```

| Risk          | `readOnlyHint` | `destructiveHint` | `openWorldHint` |
| ------------- | -------------- | ----------------- | --------------- |
| `read`        | `true`         | `false`           | `true`          |
| `write`       | `false`        | `false`           | `true`          |
| `public`      | `false`        | `false`           | `true`          |
| `destructive` | `false`        | `true`            | `true`          |

The tools that read the mirror have `readOnlyHint: true` and `openWorldHint: false`.

A tool result has the JSON text in `content`, the same object in `structuredContent`, and
`isError`. See the results in the README of `@biscuit-ts/tools`: untrusted content, a pending
approval, and errors with the code of the `BiscuitError`. A call of an unknown tool is a
protocol error (`-32602`).

`toMcpTool(tool)` and `toMcpResult(result)` do the two mappings.

## `createMcpHandler`: Streamable HTTP

```ts
function createMcpHandler(
  biscuit: Biscuit,
  options: McpHandlerOptions,
): (request: Request) => Promise<Response>

interface McpHandlerOptions {
  authenticate(request: Request): Promise<Caller | null> | Caller | null
  realm?: string // default 'biscuit'
  resourceMetadataUrl?: string // RFC 9728, for the WWW-Authenticate header
  name?: string
  version?: string
  instructions?: string
  // and the options of createTools, without `caller`
}
```

The returned function is `handleMcpRequest`. Mount it in the web process.

```ts
const handleMcpRequest = createMcpHandler(biscuit, {
  authenticate: async request => {
    const session = await sessionOf(request.headers.get('authorization'))
    return session ? { tenant: session.orgId, userId: session.userId, agent: 'mcp' } : null
  },
  actions: ['github.issues.*'],
})

// Hono
app.all('/mcp', c => handleMcpRequest(c.req.raw))
// A serverless function
export default { fetch: handleMcpRequest }
```

- **Stateless.** Each POST gets a new server and a new transport, and one caller. The answer
  is JSON. There is no session id. Nothing stays in memory between two requests.
- **`authenticate`** runs for each request. `null` gives 401 with
  `WWW-Authenticate: Bearer realm="biscuit"` (plus `resource_metadata="…"` when set).
  Biscuit does not check a token itself: the host app does.
- **GET and DELETE** give 405. The server sends no stream of its own.
- When `authenticate` throws, the answer is 500 with no detail.

The host app must check the `Origin` header when a browser can reach the endpoint.

## `serveStdio`

```ts
function serveStdio(biscuit: Biscuit, options: ServeStdioOptions): Promise<McpServer>
// ServeStdioOptions: McpServerOptions plus stdin? and stdout?
```

For a local client. The process serves one caller. Write logs to stderr.

```ts
await serveStdio(biscuit, { caller: { tenant: 'dev', userId: 'me' } })
```

## Security rules

- The caller comes from `authenticate` or from `caller`. No request field can change it.
- No tool approves an approval, returns credentials or takes a tenant as input.
- The policy of the host app decides each write and each query, as with `biscuit.run`.
