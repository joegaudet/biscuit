// Compares the ported queries with the source of Kiln, when a clone of Kiln is there.
// `KILN_SOURCE` names the clone. The default is the path of the reference clone. With no
// clone, the tests are skipped. Kiln checks these queries against the GitHub schema in its own
// test suite (packages/github/tests/queries.test.ts).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LIST_QUERY, PR_QUERY, TIMELINE_TYPES, linksQuery, restackQuery } from '../src/index.js'
import * as groups from '../src/kiln/groups.js'

const root = process.env['KILN_SOURCE'] ?? '/home/user/ref/kiln'
const queries = join(root, 'packages/github/src/queries')
const present = existsSync(join(queries, 'list.ts'))

interface KilnQueries {
  LIST_QUERY: string
  PR_QUERY: string
  TIMELINE_TYPES: readonly string[]
  restackQuery: typeof restackQuery
  linksQuery: typeof linksQuery
}

/** The query modules of Kiln import only types, so they load with no dependency of Kiln. */
async function load(): Promise<KilnQueries> {
  const [list, pr, restack, links] = await Promise.all(
    ['list.ts', 'pr.ts', 'restack.ts', 'links.ts'].map(
      file => import(/* @vite-ignore */ join(queries, file)) as Promise<Record<string, unknown>>,
    ),
  )
  return { ...list, ...pr, ...restack, ...links } as unknown as KilnQueries
}

describe.skipIf(!present)('the port against the source of Kiln', () => {
  it('has the same list query and the same PR query, character for character', async () => {
    const kiln = await load()
    expect(LIST_QUERY).toBe(kiln.LIST_QUERY)
    expect(PR_QUERY).toBe(kiln.PR_QUERY)
    expect(TIMELINE_TYPES).toEqual(kiln.TIMELINE_TYPES)
  })

  it('builds the same restack query and the same links query', async () => {
    const kiln = await load()
    const items = [
      { key: 'a', owner: 'o', repo: 'r', base: 'main', head: 'one' },
      { key: 'b', owner: 'p', repo: 'q', base: 'one', head: 'two' },
    ]
    expect(restackQuery(items)).toEqual(kiln.restackQuery(items))
    expect(restackQuery([])).toEqual(kiln.restackQuery([]))
    const repos = [
      { owner: 'o', name: 'r', folder: 'docs' },
      { owner: 'p', name: 'q', folder: 'kb' },
    ]
    expect(linksQuery(repos)).toEqual(kiln.linksQuery(repos))
  })

  it('has the words of each signal, as packages/stacks/src/enums.ts has them', () => {
    const source = readFileSync(join(root, 'packages/stacks/src/enums.ts'), 'utf8')
    const words = Object.values(groups.SIGNAL_WORDS).flatMap(set => Object.entries(set))
    expect(words).toHaveLength(14)
    for (const [value, word] of words) expect(source).toContain(`.of('${value}', '${word}')`)
  })

  it('names places in Kiln that are there: the reasons of `skipped` cite them', () => {
    const line = (file: string, number: number) =>
      readFileSync(join(root, file), 'utf8').split('\n')[number - 1]
    expect(line('packages/host/src/desktop-host.ts', 100)).toContain(
      "new Unsupported('Restack comes with the writes of WI-6')",
    )
    expect(line('packages/web/src/web-host.ts', 69)).toContain('Unsupported')
    expect(line('packages/host/src/host.ts', 69)).toContain("'restack' | 'merge' | 'collapse'")
    expect(readFileSync(join(root, 'app/app/route-map.ts'), 'utf8')).toContain(
      "this.route('pr', { path: '/pr/:owner/:repo/:number/:tab' })",
    )
    expect(existsSync(join(root, 'server'))).toBe(false)
  })
})
