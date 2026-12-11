// The OAuth sequence diagram of the landing page: the data, the step logic, and the static copy in
// docs/site/index.html that a reader sees with no JavaScript.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LANES, SCENARIOS, clampStep, renderSteps } from '../docs/site/sequence.js'

const html = readFileSync(new URL('../docs/site/index.html', import.meta.url), 'utf8')

test('each message names two lanes of the diagram', () => {
  for (const [id, scenario] of Object.entries(SCENARIOS)) {
    assert.ok(scenario.steps.length > 0, `${id} has steps`)
    for (const step of scenario.steps) {
      assert.ok(LANES.includes(step.from), `${id}: ${step.label} from ${step.from}`)
      assert.ok(LANES.includes(step.to), `${id}: ${step.label} to ${step.to}`)
      assert.ok(step.label.length <= 28, `${id}: the label "${step.label}" is short`)
      assert.ok(step.title && step.detail, `${id}: ${step.label} has a title and a detail`)
    }
  }
})

test('the success path ends at the browser with a connection', () => {
  const steps = SCENARIOS.success.steps
  assert.equal(steps[0].from, 'browser')
  assert.equal(steps.at(-1).to, 'browser')
  assert.equal(steps.at(-1).error, undefined)
  assert.ok(
    steps.some(step => step.from === 'app' && step.to === 'service'),
    'a code exchange',
  )
})

test('each failure ends at the browser with the error code of the server', () => {
  const codes = {
    'wrong-browser': 'session_mismatch',
    'bad-state': 'invalid_input',
    refused: 'refused',
    upstream: 'upstream',
  }
  for (const [id, code] of Object.entries(codes)) {
    const last = SCENARIOS[id].steps.at(-1)
    assert.equal(last.from, 'app', id)
    assert.equal(last.to, 'browser', id)
    assert.equal(last.error, code, id)
    assert.ok(last.label.includes(code), `${id}: the label shows ${code}`)
  }
})

test('a failure starts with the same steps as the success path', () => {
  for (const [id, scenario] of Object.entries(SCENARIOS)) {
    const first = scenario.steps[0]
    assert.deepEqual(first, SCENARIOS.success.steps[0], id)
  }
})

test('clampStep keeps the step in the scenario', () => {
  assert.equal(clampStep(5, -1), 0)
  assert.equal(clampStep(5, 0), 0)
  assert.equal(clampStep(5, 4), 4)
  assert.equal(clampStep(5, 9), 4)
})

test('the page has the success path as static HTML', () => {
  const match = html.match(/<ol class="seq"[^>]*>([\s\S]*?)<\/ol>/)
  assert.ok(match, 'index.html has <ol class="seq">')
  const squash = text => text.replace(/\s+/g, ' ').replace(/> </g, '><').trim()
  assert.equal(squash(match[1]), squash(renderSteps(SCENARIOS.success.steps)))
})
