import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { extensions, classicEmberSupport, ember } from '@embroider/vite'
import { babel } from '@rollup/plugin-babel'

const shim = name => fileURLToPath(new URL(`./app/shims/${name}.ts`, import.meta.url))

export default defineConfig({
  // Served from ember-workbench.dev/biscuit/guide/.
  base: '/biscuit/guide/',
  resolve: {
    // The demo runs @biscuit-ts/core and @biscuit-ts/test-support in the page. Their builds
    // import Node modules. Each shim says what it gives and what it does not.
    alias: [
      { find: /^(node:)?crypto$/, replacement: shim('crypto') },
      { find: /^(node:)?fs$/, replacement: shim('fs') },
      { find: /^(node:)?path$/, replacement: shim('path') },
      { find: /^(node:)?worker_threads$/, replacement: shim('worker-threads') },
    ],
  },
  plugins: [classicEmberSupport(), ember(), babel({ babelHelpers: 'runtime', extensions })],
})
