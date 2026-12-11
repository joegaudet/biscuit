import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const schemas = process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas'
const sdk = `${schemas}/slack/node-slack-sdk-web-api/methods.ts`
const openapi = `${root}schema/.generated/web-api.openapi.json`
const codegenBin = `${root}node_modules/@biscuit-ts/codegen/dist/bin.js`

function run(args: string[]): string {
  return execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', stdio: 'pipe' })
}

describe('generated files', () => {
  // The committed OpenAPI file is the input of codegen, so this check runs each time the
  // codegen package is built.
  it.skipIf(!existsSync(openapi) || !existsSync(codegenBin))(
    'src/.generated is what biscuit-codegen writes from the committed schema',
    () => {
      const output = run([codegenBin, '--check', '--config', 'scripts/biscuit.codegen.ts'])
      expect(output).toContain('slack: 313 operations, current')
    },
    60_000,
  )

  // The SDK source is not in the repo. Without it, the run prints a SKIPPED line.
  const hasSdk = existsSync(sdk)
  if (!hasSdk) console.log(`SKIPPED: the Slack SDK source is not at ${sdk}`)
  it.skipIf(!hasSdk)(
    'the committed schema and the method table are what the extract script writes',
    () => {
      expect(run(['scripts/extract.ts', '--check'])).toContain('is current')
    },
    60_000,
  )
})
