import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { json, problem } from '@harnessed-ts/ember/mock'
import type { Connection, ConnectionStatus } from '@biscuit-ts/core'
import type { SyncStatus } from '@biscuit-ts/server/client'
import { ConnectionState } from '@biscuit-ts/worker/lifecycle'
import { BiscuitSyncStatus, STATUS_LABELS } from '@biscuit-ts/ember'
import { SyncStatusHarness } from 'test-app/tests/harnesses'
import { api, gate, setupApi } from 'test-app/tests/helpers/api'
import { axeViolations } from 'test-app/tests/helpers/axe'
import { connection, problemOf, syncState } from 'test-app/tests/helpers/fixtures'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Makes the page say that the tab is hidden or shown, as a browser does. */
function setTabHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

module('<BiscuitSyncStatus>', function (hooks) {
  setupRenderingTest(hooks)
  setupApi(hooks)
  hooks.afterEach(() => {
    // Back to the real property of the document.
    delete (document as unknown as { hidden?: boolean }).hidden
  })

  async function server(shown: Connection, sync: readonly SyncStatus[] | (() => readonly SyncStatus[])) {
    const mocked = api()
    await mocked
      .get('/biscuit/connections/:id')
      .reply(() => json({ connection: shown, sync: sync instanceof Function ? sync() : sync }))
    return mocked
  }

  test('shows a loading state, then one row for each resource', async function (assert) {
    const hold = gate()
    const shown = connection()
    const mocked = api()
    await mocked.get('/biscuit/connections/:id').reply(async () => {
      await hold.wait
      return json({
        connection: shown,
        sync: [syncState(), syncState({ resource: 'pulls', records: 7, lastRunAt: undefined })],
      })
    })

    const rendering = render(
      <template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>,
    )
    const panel = new SyncStatusHarness(ember())
    await panel.isLoading.should.be.true()
    await panel.status.should.equal('live')
    hold.open()
    await rendering

    await panel.isLoading.should.be.false()
    await panel.rowCount.should.equal(2)
    const issues = await panel.row('issues')
    await issues.phase.should.equal('Polling')
    await issues.records.should.equal('1200')
    await issues.lastRun.should.equal('2026-12-11T09:55:00.000Z')
    await issues.nextRun.should.equal('2026-12-11T10:05:00.000Z')
    await issues.issueKind.should.equal('none')
    await issues.issueText.should.equal('None')
    const pulls = await panel.row('pulls')
    await pulls.lastRun.should.be.null()
    await panel.hasBackfill.should.be.false()
    await panel.stateText.should.equal('Live The mirror is current.')
    await panel.stateRole.should.equal('status')
    assert.deepEqual(await axeViolations(), [])
  })

  test('the lifecycle steps are the states of the shared machine', async function (assert) {
    const states = (ConnectionState.values as ConnectionState[]).map(
      state => state.value as ConnectionStatus,
    )
    assert.deepEqual(
      Object.keys(STATUS_LABELS).sort(),
      [...states].sort(),
      'each state of the machine has a label, and no label is for a state that it lacks',
    )
    const byId = new Map(states.map(status => [`conn-${status}`, connection({ id: `conn-${status}`, status })]))
    const mocked = api()
    await mocked
      .get('/biscuit/connections/:id')
      .reply(({ params }) => json({ connection: byId.get(params.id as string), sync: [] }))

    for (const status of states) {
      const shown = byId.get(`conn-${status}`) as Connection
      await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
      const panel = new SyncStatusHarness(ember())
      await panel.stepValues.should.eql(states)
      await panel.steps.should.eql(states.map(value => STATUS_LABELS[value]))
      await panel.currentSteps.should.eql([status])
      await panel.status.should.equal(status)
    }
  })

  test('a failure count and a rate-limit wait are shown as sentences', async function (assert) {
    const until = new Date(Date.now() + 14 * 60_000).toISOString()
    const shown = connection({ status: 'degraded' })
    await server(shown, [
      syncState({
        resource: 'issues',
        error: 'failed 3 times: GET https://api.example.test/issues returned 500.',
      }),
      syncState({ resource: 'pulls', error: `rate-limited until ${until}`, nextRunAt: until }),
      syncState({ resource: 'repos', error: 'failed 1 time: The service timed out.' }),
    ])
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    const issues = await panel.row('issues')
    await issues.issueKind.should.equal('failed')
    await issues.issueText.should.equal(
      'Failed 3 times in a row. Last error: GET https://api.example.test/issues returned 500.',
    )
    const pulls = await panel.row('pulls')
    await pulls.issueKind.should.equal('rate-limited')
    await pulls.issueText.should.match(
      /^Waits for the rate limit of the service: about 1[34] minutes\. Until .+\.$/,
    )
    await pulls.waitUntil.should.equal(until)
    const repos = await panel.row('repos')
    await repos.issueText.should.equal('Failed 1 time. Last error: The service timed out.')
    await panel.stateText.should.equal(
      'Degraded A sync failed several times. The worker tries again.',
    )
    assert.deepEqual(await axeViolations(), [])
  })

  test('the backfill shows counts, and no percent when the total is not known', async function (assert) {
    const shown = connection({ status: 'backfill' })
    await server(shown, [
      syncState({ resource: 'issues', phase: 'backfill', records: 1200 }),
      syncState({ resource: 'pulls', phase: 'poll', records: 34 }),
    ])
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.hasBackfill.should.be.true()
    await panel.hasProgressBar.should.be.false()
    await panel.backfillText.should.equal(
      '1 of 2 started resources finished. 1,234 records read. Progress is not known: the service gives no total.',
    )
    await (await panel.row('issues')).phase.should.equal('Backfill')
    assert.deepEqual(await axeViolations(), [])
  })

  test('the backfill shows a percent only when the host app gives a total', async function (assert) {
    const shown = connection({ status: 'backfill' })
    await server(shown, [syncState({ resource: 'issues', phase: 'backfill', records: 500 })])
    await render(
      <template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} @total={{2000}} /></template>,
    )
    const panel = new SyncStatusHarness(ember())

    await panel.hasProgressBar.should.be.true()
    await panel.progressValue.should.equal('25')
    await panel.backfillText.should.equal(
      '0 of 1 started resource finished. 500 records read. 25% of about 2,000.',
    )
    assert.deepEqual(await axeViolations(), [])
  })

  test('shows an empty state when no sync has started', async function (assert) {
    const shown = connection({ status: 'connecting' })
    await server(shown, [])
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.emptyText.should.equal('No sync has started for this connection.')
    await panel.rowCount.should.equal(0)
    await panel.currentSteps.should.eql(['connecting'])
    assert.deepEqual(await axeViolations(), [])
  })

  test('shows an error state with a retry', async function (assert) {
    let fail = true
    const shown = connection()
    const mocked = api()
    await mocked
      .get('/biscuit/connections/:id')
      .reply(() =>
        fail
          ? problem(problemOf(502, 'UPSTREAM', 'The database did not answer.') as never)
          : json({ connection: shown, sync: [syncState()] }),
      )
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.loadError.should.match(
      /^Could not load the sync status\. The database did not answer\./,
    )
    assert.deepEqual(await axeViolations(), [])
    fail = false
    await panel.retry()
    await panel.loadError.should.be.null()
    await panel.rowCount.should.equal(1)
  })

  test('a connection that needs a new grant says so', async function () {
    const shown = connection({ status: 'needs-reauth' })
    await server(shown, [syncState()])
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.stateText.should.equal(
      'Needs reconnect The service refused the grant. Connect again to continue.',
    )
    await panel.currentSteps.should.eql(['needs-reauth'])
  })

  test('the panel follows the status of the server, not the stale argument', async function () {
    const stale = connection({ status: 'backfill' })
    await server(connection({ status: 'live' }), [syncState()])
    await render(<template><BiscuitSyncStatus @connection={{stale}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.status.should.equal('live')
    await panel.polling.should.equal('off')
    await panel.pollingText.should.equal('Updates are off.')
  })

  test('it polls, and pauses while the tab is hidden', async function (assert) {
    let records = 100
    const shown = connection({ status: 'backfill' })
    const mocked = await server(shown, () => [
      syncState({ phase: 'backfill', records: (records += 1) }),
    ])
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{25}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.polling.should.equal('on')
    await panel.recordCount('issues').should.be.above(100)
    // No action of the test: the timer of the panel reads again.
    await panel.recordCount('issues').should.be.above(103)

    setTabHidden(true)
    await panel.polling.should.equal('paused')
    await panel.pollingText.should.equal('Updates are paused while the tab is hidden.')
    await pause(60)
    const whileHidden = mocked.calls('GET /biscuit/connections/:id').length
    await pause(200)
    assert.strictEqual(
      mocked.calls('GET /biscuit/connections/:id').length,
      whileHidden,
      'no request while the tab is hidden',
    )

    setTabHidden(false)
    await panel.polling.should.equal('on')
    await panel.recordCount('issues').should.be.above(whileHidden + 101)
  })

  test('it reads at once when the tab is back', async function (assert) {
    const shown = connection()
    const mocked = await server(shown, [syncState()])
    // The timer of this panel does not run in the time of the test.
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{600000}} /></template>)
    const panel = new SyncStatusHarness(ember())
    await panel.pollingText.should.equal('Updates every 600 seconds.')
    assert.strictEqual(mocked.calls('GET /biscuit/connections/:id').length, 1)

    setTabHidden(true)
    await settled()
    assert.strictEqual(mocked.calls('GET /biscuit/connections/:id').length, 1)
    setTabHidden(false)
    await settled()
    assert.strictEqual(mocked.calls('GET /biscuit/connections/:id').length, 2)
  })

  test('Refresh reads again', async function (assert) {
    let records = 0
    const shown = connection()
    const mocked = await server(shown, () => [syncState({ records: (records += 10) })])
    await render(<template><BiscuitSyncStatus @connection={{shown}} @pollMs={{0}} /></template>)
    const panel = new SyncStatusHarness(ember())

    await panel.recordsOf('issues').should.equal('10')
    await panel.refresh()
    await panel.recordsOf('issues').should.equal('20')
    assert.strictEqual(mocked.calls('GET /biscuit/connections/:id').length, 2)
  })
})
