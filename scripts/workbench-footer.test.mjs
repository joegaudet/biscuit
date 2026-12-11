// The footer of each page is the shared Ember Workbench footer, and it is current.
// Run with `node --test scripts/*.test.mjs`.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import { check } from './workbench-footer/footer.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('Ember Workbench footer', () => {
  it('is current in every target of workbench-footer.json', () => {
    assert.deepEqual(check(root), [])
  })
})
