import { readdirSync } from 'node:fs'
import { defineConfig } from 'tsup'

// One entry for each group of generated actions: `@biscuit-ts/github/actions/<group>`.
const generated = 'src/.generated'
const groups = readdirSync(generated, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)

// JS only: `tsc --build` writes the declarations next to it.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    base: 'src/base.ts',
    ...Object.fromEntries(
      groups.map(group => [`actions/${group}`, `${generated}/${group}/entry.ts`]),
    ),
  },
  // ESM only: every target loads it, Node 22 included (`require(esm)`).
  format: ['esm'],
  target: 'es2022',
  dts: false,
  // The generated schemas are data. A source map would double the size of the package.
  sourcemap: false,
  // Removes old chunks, and keeps the declarations that `tsc` wrote.
  clean: ['!**/*.d.ts'],
  treeshake: true,
})
