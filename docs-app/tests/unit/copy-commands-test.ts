import { module, test } from 'qunit'

/**
 * The guide and the landing page show `npx @biscuit-ts/cli add <part>`, the CLI that copies the
 * source of a part into an app (the page "Copy the source"). These tests hold each command to
 * the manifest of the CLI (packages/cli/registry, written by `pnpm build`): each command names
 * parts that the CLI has.
 */
const pages = import.meta.glob<string>('../../app/templates/*.gts', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const site = import.meta.glob<string>('../../../docs/site/index.html', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const manifests = Object.values(
  import.meta.glob<{ items: Record<string, unknown> }>(
    '../../../packages/cli/registry/manifest.json',
    { import: 'default', eager: true },
  ),
)

/** The names in each `add` command. Flags, file names and placeholders are not names. */
const copyCommands = (source: string): string[][] =>
  [...source.matchAll(/(?:npx @biscuit-ts\/cli(?:@latest)?|biscuit\.mjs) add ([^\n<`#]+)/g)].map(
    match => match[1]!.split(/\s+/).filter(arg => /^[a-z][a-z-]*$/.test(arg)),
  )

module('Unit | copy commands', function () {
  test('the manifest of the CLI is built', function (assert) {
    assert.strictEqual(manifests.length, 1, 'run `pnpm build` to write packages/cli/registry')
  })

  test('the page "Copy the source" and the landing page show copy commands', function (assert) {
    const copy = Object.entries(pages).find(([path]) => path.endsWith('/copy.gts'))?.[1] ?? ''
    assert.true(copyCommands(copy).length >= 3, 'copy.gts has copy commands')
    const landing = Object.values(site)[0] ?? ''
    assert.true(copyCommands(landing).length >= 3, 'docs/site/index.html has copy commands')
  })

  test('each copy command names parts that the CLI has', function (assert) {
    const items = manifests[0]?.items ?? {}
    let names = 0
    for (const [path, source] of [...Object.entries(pages), ...Object.entries(site)]) {
      for (const command of copyCommands(source)) {
        for (const name of command) {
          names++
          assert.true(name in items, `${path}: ${name}`)
        }
      }
    }
    assert.true(names > 0, `checked ${names} names`)
  })
})
