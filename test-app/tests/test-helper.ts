import Application from 'test-app/app'
import config from 'test-app/config/environment'
import * as QUnit from 'qunit'
import { setApplication } from '@ember/test-helpers'
import { setup } from 'qunit-dom'
import { configure } from '@harnessed-ts/core'
import { install } from '@harnessed-ts/qunit'
import '@harnessed-ts/should/register'
import { start as qunitStart, setupEmberOnerrorValidation } from 'ember-qunit'

// The harnessed matchers and the `should` assertions, once for all test files.
install(QUnit)
// `testId('biscuit-approval')` finds an element with the attribute `data-biscuit-approval`.
// A `should` retries until it passes: the sync status panel polls.
configure({ testIdAttribute: 'data-*', retryAssertions: true })

export function start() {
  setApplication(Application.create(config.APP))
  setup(QUnit.assert)
  setupEmberOnerrorValidation()
  qunitStart()
}
