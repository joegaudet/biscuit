// `tsc --build` for the project references of tsconfig.json. With no references, tsc fails
// (TS18002), so this script does nothing until the first package is in the list.
//
//   node scripts/tsc-build.mjs [--force]
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const { references = [] } = JSON.parse(readFileSync('tsconfig.json', 'utf8'))
if (references.length === 0) {
  console.log('tsc --build: tsconfig.json has no references yet, nothing to build')
} else {
  const args = ['exec', 'tsc', '--build', ...process.argv.slice(2)]
  process.exit(spawnSync('pnpm', args, { stdio: 'inherit' }).status ?? 1)
}
