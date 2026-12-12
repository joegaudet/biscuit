// The gem and the Python package release with the npm packages, from the same tag. PyPI and
// RubyGems never take a version number again, so a wrong number is permanent.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const npm = JSON.parse(read('packages/core/package.json')).version

test('the gem has the version of the npm packages', () => {
  assert.equal(
    read('ruby/biscuit-ts-rails/lib/biscuit/version.rb').match(/VERSION = "(.+)"/)[1],
    npm,
  )
})

test('the Python package has the version of the npm packages', () => {
  assert.equal(read('python/biscuit-django/pyproject.toml').match(/^version = "(.+)"/m)[1], npm)
})
