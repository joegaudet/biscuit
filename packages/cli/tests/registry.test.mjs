// The registry of this repo: copy.config.json gives each connector and each Ember component of
// Biscuit, and a copy of each one has every file that it imports.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildRegistry } from '../lib/build-registry.mjs'
import { run } from '../lib/copy.mjs'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(pkg, '../..')
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version
const outDir = mkdtempSync(join(tmpdir(), 'biscuit-registry-'))
const manifest = buildRegistry({ configFile: join(pkg, 'copy.config.json'), outDir })

const CONNECTORS = ['benchdog', 'github', 'kiln', 'linear', 'lumberyard', 'notion', 'slack']
const COMPONENTS = ['approval-card', 'approvals', 'connect', 'fields', 'records', 'sync-status']

/** Runs the CLI against the registry, in a new app with no dependencies. */
async function add(...argv) {
  const cwd = mkdtempSync(join(tmpdir(), 'biscuit-app-'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'my-app' }))
  const installs = []
  let out = ''
  const code = await run(['add', ...argv], {
    cwd,
    registryDir: outDir,
    isTTY: false,
    stdout: text => (out += text),
    stderr: () => {},
    install: (pm, specs) => installs.push({ pm, specs }),
  })
  return { code, cwd, installs, out }
}

test('the registry has the connectors, the Ember components and the Marquetry catalog', () => {
  assert.deepEqual(
    Object.keys(manifest.items).sort(),
    [...CONNECTORS, 'github-base', ...COMPONENTS, 'marquetry'].sort(),
  )
  assert.equal(manifest.command, 'biscuit')
  assert.equal(manifest.config, 'biscuit.json')
  assert.equal(manifest.path, 'app/biscuit')
  assert.equal(manifest.version, version)
  // The CLI is in the fixed group: it has the version of the packages that it copies.
  const core = JSON.parse(readFileSync(join(root, 'packages/core/package.json'), 'utf8'))
  assert.equal(version, core.version)
})

test('each file of each item is in the registry', () => {
  for (const [name, item] of Object.entries(manifest.items)) {
    for (const file of item.files)
      assert.ok(existsSync(join(outDir, 'files', file)), `${name}: ${file}`)
    for (const other of item.registryDependencies)
      assert.ok(manifest.items[other], `${name}: ${other}`)
    for (const dependency of item.dependencies) {
      assert.ok(manifest.dependencies[dependency], `${name}: ${dependency}`)
    }
  }
})

test('no item copies a test, test-support, codegen or the runtime', () => {
  for (const [name, item] of Object.entries(manifest.items)) {
    for (const file of item.files) assert.doesNotMatch(file, /\.test\.|tests\//, `${name}: ${file}`)
    for (const other of ['test-support', 'codegen', 'store', 'server', 'worker', 'tools', 'mcp'])
      assert.notEqual(item.package, `@biscuit-ts/${other}`, name)
  }
})

test('each connector is one item in its own folder, and installs @biscuit-ts/core', () => {
  for (const name of CONNECTORS) {
    const item = manifest.items[name]
    assert.equal(item.package, `@biscuit-ts/${name}`)
    assert.ok(item.files.includes(`${name}/index.ts`), name)
    assert.ok(
      item.files.every(file => file.startsWith(`${name}/`)),
      name,
    )
    assert.ok(item.dependencies.includes('@biscuit-ts/core'), name)
  }
  assert.equal(manifest.dependencies['@biscuit-ts/core'], `^${version}`)
})

test('github-base is the GitHub connector with no generated REST action', () => {
  const base = manifest.items['github-base']
  assert.ok(base.files.includes('github/base.ts'))
  assert.ok(base.files.every(file => !file.includes('.generated/')))
  assert.deepEqual(manifest.items.github.registryDependencies, ['github-base'])
  assert.ok(manifest.items.github.files.some(file => file.startsWith('github/.generated/')))
})

test('linear copies its generated module with a test name, because its index imports it', () => {
  assert.ok(manifest.items.linear.files.includes('linear/.generated/push-subscription-test.ts'))
})

test('kiln reads GitHub through @biscuit-ts/github from npm', () => {
  assert.ok(manifest.items.kiln.dependencies.includes('@biscuit-ts/github'))
  assert.equal(manifest.dependencies['@biscuit-ts/github'], `^${version}`)
})

test('the components use the biscuit service and the shared format helpers', () => {
  for (const name of COMPONENTS) {
    const item = manifest.items[name]
    assert.equal(item.package, '@biscuit-ts/ember')
    assert.ok(item.files.includes(`ember/components/${name}.gts`), name)
  }
  assert.ok(manifest.items['approval-card'].files.includes('ember/services/biscuit.ts'))
  assert.deepEqual(manifest.items.approvals.registryDependencies, ['approval-card'])
})

test('add notion copies the connector into app/biscuit/notion and installs @biscuit-ts/core', async () => {
  const { code, cwd, installs } = await add('notion')
  assert.equal(code, 0)
  for (const file of ['notion/index.ts', 'notion/connector.ts', 'notion/.generated/index.ts']) {
    assert.equal(
      readFileSync(join(cwd, 'app/biscuit', file), 'utf8'),
      readFileSync(join(outDir, 'files', file), 'utf8'),
      file,
    )
  }
  const record = JSON.parse(readFileSync(join(cwd, 'biscuit.json'), 'utf8'))
  assert.equal(record.path, 'app/biscuit')
  assert.ok(record.files['notion/index.ts'])
  assert.equal(installs[0].pm, 'npm')
  assert.ok(installs[0].specs.includes(`@biscuit-ts/core@^${version}`))
})

test('add approvals copies the approval card too, and says how to get the service', async () => {
  const { code, cwd, installs, out } = await add('approvals')
  assert.equal(code, 0)
  for (const file of [
    'ember/components/approvals.gts',
    'ember/components/approval-card.gts',
    'ember/services/biscuit.ts',
  ]) {
    assert.ok(existsSync(join(cwd, 'app/biscuit', file)), file)
  }
  assert.ok(installs[0].specs.some(spec => spec.startsWith('@biscuit-ts/server@')))
  assert.match(out, /app\/services\/biscuit\.ts/)
})
