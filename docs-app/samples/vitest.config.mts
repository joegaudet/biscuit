import { defineConfig } from 'vitest/config'

// The node-side tests of the guide: the single-box recipe, and the samples that run.
export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
