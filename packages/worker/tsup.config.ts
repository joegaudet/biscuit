import { defineConfig } from 'tsup'

// JS only: `tsc --build` writes the declarations next to it.
// `target: 'es2022'` makes esbuild lower the TC39 decorators of the lifecycle machine, so the
// output runs on Node 22 and in a browser bundle with no decorator support.
export default defineConfig({
  entry: ['src/index.ts', 'src/lifecycle.ts'],
  // ESM only: every target loads it, Node 22 included (`require(esm)`).
  format: ['esm'],
  target: 'es2022',
  dts: false,
  sourcemap: true,
  clean: false,
  treeshake: true,
})
