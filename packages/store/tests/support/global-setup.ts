// Gives the tests a real PostgreSQL when `BISCUIT_TEST_BACKEND` is `postgres` or `all`.
// With `BISCUIT_TEST_DATABASE_URL`, it uses that server. Without it, it makes a throwaway
// cluster in a temporary directory, on a free port, and removes it at the end.
import { execFileSync } from 'node:child_process'
import { chownSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  export interface ProvidedContext {
    /** The URL of a superuser of the real PostgreSQL, or '' when there is none. */
    postgresUrl: string
    /** Why there is no real PostgreSQL, when the tests asked for one. */
    postgresSkip: string
  }
}

function binDir(): string | undefined {
  if (process.env.BISCUIT_TEST_PG_BIN) return process.env.BISCUIT_TEST_PG_BIN
  const root = '/usr/lib/postgresql'
  if (!existsSync(root)) return undefined
  const versions = readdirSync(root)
    .filter(version => existsSync(join(root, version, 'bin', 'pg_ctl')))
    .sort((left, right) => Number(right) - Number(left))
  return versions[0] === undefined ? undefined : join(root, versions[0], 'bin')
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() =>
        address && typeof address === 'object' ? resolve(address.port) : reject(),
      )
    })
  })

export default async function setup(project: TestProject): Promise<(() => void) | void> {
  const backend = process.env.BISCUIT_TEST_BACKEND ?? 'pglite'
  project.provide('postgresUrl', '')
  project.provide('postgresSkip', '')
  if (backend !== 'postgres' && backend !== 'all') return
  if (process.env.BISCUIT_TEST_DATABASE_URL) {
    project.provide('postgresUrl', process.env.BISCUIT_TEST_DATABASE_URL)
    return
  }
  const skip = (reason: string) => {
    console.warn(`\n[biscuit store] The PostgreSQL tests do NOT run: ${reason}\n`)
    project.provide('postgresSkip', reason)
  }
  const bin = binDir()
  if (bin === undefined)
    return skip('no PostgreSQL binaries. Set BISCUIT_TEST_PG_BIN or BISCUIT_TEST_DATABASE_URL.')

  // postgres does not run as root: as root, each command runs as the `postgres` user.
  const root = userInfo().uid === 0
  const osUser = process.env.BISCUIT_TEST_PG_OS_USER ?? 'postgres'
  const run = (command: string, args: string[]) =>
    root
      ? execFileSync('runuser', ['-u', osUser, '--', join(bin, command), ...args], {
          stdio: 'pipe',
        })
      : execFileSync(join(bin, command), args, { stdio: 'pipe' })

  const dir = mkdtempSync(join(tmpdir(), 'biscuit-pg-'))
  try {
    if (root) {
      const uid = Number(execFileSync('id', ['-u', osUser]).toString().trim())
      const gid = Number(execFileSync('id', ['-g', osUser]).toString().trim())
      chownSync(dir, uid, gid)
    }
    const data = join(dir, 'data')
    const port = await freePort()
    run('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-sync', '-E', 'UTF8'])
    const serverOptions = `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir} -c fsync=off`
    run('pg_ctl', ['-D', data, '-o', serverOptions, '-l', join(dir, 'log'), '-w', 'start'])
    project.provide('postgresUrl', `postgres://postgres@127.0.0.1:${port}/postgres`)
    return () => {
      try {
        run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop'])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    return skip(
      `the throwaway cluster did not start (${error instanceof Error ? error.message.split('\n')[0] : 'error'}).`,
    )
  }
}
