import { existsSync, readdirSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// One run covers every package's unit tests. vitest fails on a `projects` glob with no match,
// so the list is empty until the first package is there.
const projects = readdirSync('packages')
  .map(dir => `packages/${dir}`)
  .filter(dir => existsSync(`${dir}/package.json`))

export default defineConfig({
  test: projects.length > 0 ? { projects } : { include: [], passWithNoTests: true },
})
