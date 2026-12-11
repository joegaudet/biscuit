import { writeFile } from 'node:fs/promises'
import { defineConfig } from 'tsup'

// JS only: `tsc --build` writes the declarations next to it.
export default defineConfig({
  entry: [
    'src/index.ts',
    'src/client.ts',
    'src/node.ts',
    'src/express.ts',
    'src/hono.ts',
    'src/fastify.ts',
  ],
  // ESM only: every target loads it, Node 22 included (`require(esm)`).
  format: ['esm'],
  target: 'es2022',
  dts: false,
  sourcemap: true,
  clean: false,
  treeshake: true,
  // `openapi.json` comes from the route table of the build. A test fails when it is stale.
  async onSuccess() {
    const built = new URL(`./dist/index.js?${Date.now()}`, import.meta.url).href
    const { openApiDocument } = (await import(built)) as { openApiDocument: () => unknown }
    const prettier = await import('prettier')
    const target = new URL('./openapi.json', import.meta.url)
    // The style of the repo, so `prettier --check` passes on the file.
    const style = await prettier.resolveConfig(target)
    const text = await prettier.format(JSON.stringify(openApiDocument()), {
      ...style,
      parser: 'json',
    })
    await writeFile(target, text)
  },
})
