// The entries that read the mirror through the `biscuit` service: the record card by
// reference, the record list, the linked records and the connection status.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { json, problem } from '@harnessed-ts/ember/mock'
import type { Spec } from '@ember-marquetry/core'
import { Render } from '@ember-marquetry/ember'
import type { StoredRecord } from '@biscuit-ts/core'
import { biscuitCatalog, biscuitRegistry } from '@biscuit-ts/marquetry'
import { BiscuitCardHarness, MarquetryPageHarness, specOf } from 'test-app/tests/harnesses/marquetry'
import { api, gate, setupApi } from 'test-app/tests/helpers/api'
import { axeViolations } from 'test-app/tests/helpers/axe'
import { connection, link, problemOf, refOf, stored, syncState } from 'test-app/tests/helpers/fixtures'

const XSS = '<img src=x onerror="window.__biscuitXss = true">'
const flag = () => (window as unknown as { __biscuitXss?: boolean }).__biscuitXss

const issue = stored()
const message = stored({
  connector: 'slack',
  type: 'message',
  id: 'm-1',
  title: undefined,
  url: 'https://acme.slack.example.test/archives/C1/p1',
  shared: { type: 'message', body: 'See the issue.', sentAt: '2026-12-11T09:00:00.000Z' },
})
const pull = stored({
  type: 'pull_request',
  id: '7',
  title: 'Fix the build',
  url: 'https://github.com/acme/app/pull/7',
  shared: { type: 'work-item', title: 'Fix the build', key: '#7', state: 'in-progress', kind: 'pull-request' },
})
const MIRROR: readonly StoredRecord[] = [issue, message, pull]

module('marquetry | entries that read the mirror', function (hooks) {
  setupRenderingTest(hooks)
  setupApi(hooks)
  hooks.beforeEach(() => {
    delete (window as unknown as { __biscuitXss?: boolean }).__biscuitXss
  })

  /** The mirror of the test: a record for each known reference, and 404 for each other one. */
  async function mirror(records: readonly StoredRecord[] = MIRROR) {
    const mocked = api()
    await mocked.get('/biscuit/records/:connector/:type/:id').reply(({ params }) => {
      const found = records.find(
        record => record.connector === params.connector && record.type === params.type && record.id === params.id,
      )
      return found
        ? json({ record: found })
        : problem(problemOf(404, 'NOT_FOUND', 'No such record.') as never)
    })
    return mocked
  }

  function show(spec: Spec) {
    const rendering = render(
      <template>
        <div data-mq-page>
          <Render @spec={{spec}} @catalog={{biscuitCatalog}} @registry={{biscuitRegistry}} />
        </div>
      </template>,
    )
    return {
      rendering,
      card: new BiscuitCardHarness(ember()),
      page: new MarquetryPageHarness(ember()),
    }
  }

  // ───────────────────────────── BiscuitRecordCard ─────────────────────────────

  test('BiscuitRecordCard loads the record by its reference', async function (assert) {
    const hold = gate()
    const mocked = api()
    await mocked.get('/biscuit/records/:connector/:type/:id').reply(async () => {
      await hold.wait
      return json({ record: issue })
    })
    const { rendering, card, page } = show(specOf('BiscuitRecordCard', refOf(issue)))

    await card.isLoading.should.be.true()
    await card.recordCount.should.equal(0)
    hold.open()
    await rendering

    await page.elements.should.eql(['main'])
    await card.name.should.equal('BiscuitRecordCard')
    await card.isLoading.should.be.false()
    await card.record().title.should.equal('#42 The build fails on main')
    await card.record().workState.should.equal('Open')
    await card.record().linkHref.should.equal('https://github.com/acme/app/issues/42')
    assert.deepEqual(mocked.lastCall('GET /biscuit/records/:connector/:type/:id')?.params, {
      connector: 'github',
      type: 'issue',
      id: '42',
    })
    assert.strictEqual(mocked.calls().length, 1, 'one request')
    assert.deepEqual(await axeViolations(), [])
  })

  test('BiscuitRecordCard says when the mirror has no such record', async function (assert) {
    await mirror()
    const { rendering, card } = show(specOf('BiscuitRecordCard', { connector: 'github', type: 'issue', id: 'gone' }))
    await rendering

    await card.missingText.should.equal('No such record, or you cannot see it: github issue gone')
    await card.recordCount.should.equal(0)
    assert.deepEqual(await axeViolations(), [])
  })

  test('BiscuitRecordCard shows an error and loads again', async function (assert) {
    let fail = true
    const mocked = api()
    await mocked
      .get('/biscuit/records/:connector/:type/:id')
      .reply(() =>
        fail
          ? problem(problemOf(500, 'INTERNAL', 'The store is down.') as never)
          : json({ record: issue }),
      )
    const { rendering, card } = show(specOf('BiscuitRecordCard', refOf(issue)))
    await rendering

    await card.loadError.should.include('Could not load the record. The store is down.')
    assert.deepEqual(await axeViolations(), [])

    fail = false
    await card.retry()
    await card.loadError.should.be.null()
    await card.record().title.should.equal('#42 The build fails on main')
  })

  test('BiscuitRecordCard shows the content of the mirror as text', async function (assert) {
    await mirror([
      stored({
        url: 'javascript:alert(1)',
        shared: { type: 'work-item', title: XSS, body: XSS, state: 'open', kind: 'issue', labels: [XSS] },
      }),
    ])
    const { rendering, card } = show(specOf('BiscuitRecordCard', refOf(issue)))
    await rendering

    await card.record().title.should.equal(XSS)
    await card.record().body.should.equal(XSS)
    await card.markupCount.should.equal(0)
    await settled()
    assert.strictEqual(flag(), undefined)
  })

  test('the id in a reference is data: it goes in the path as one encoded part', async function (assert) {
    const mocked = await mirror()
    const { rendering, card } = show(
      specOf('BiscuitRecordCard', { connector: 'github', type: 'issue', id: '../../approvals/apr-1/approve' }),
    )
    await rendering

    await card.missingText.should.include('No such record')
    const call = mocked.lastCall('GET /biscuit/records/:connector/:type/:id')
    assert.strictEqual(call?.params.id, '../../approvals/apr-1/approve', 'still the id of a record read')
    assert.strictEqual(mocked.calls().length, 1)
  })

  // ───────────────────────────── BiscuitRecordList ─────────────────────────────

  test('BiscuitRecordList shows references and inline records under a title', async function (assert) {
    const mocked = await mirror()
    const { rendering, card } = show(
      specOf('BiscuitRecordList', {
        title: 'What I found',
        records: [
          refOf(issue),
          { shared: { type: 'repo', name: 'app', fullName: 'acme/app' }, connector: 'github', url: 'https://github.com/acme/app' },
          refOf(message),
          { connector: 'github', type: 'issue', id: 'gone' },
        ],
      }),
    )
    await rendering

    await card.name.should.equal('BiscuitRecordList')
    await card.listTitle.should.equal('What I found')
    await card.itemCount.should.equal(4)
    await card.recordKinds.should.eql(['work-item', 'repo', 'message'])
    await card.recordTitles.should.eql(['#42 The build fails on main', 'acme/app', ''])
    await card.record(2).body.should.equal('See the issue.')
    await card.missingCount.should.equal(1)
    await card.source.should.equal('From github')
    assert.strictEqual(mocked.calls('GET /biscuit/records/:connector/:type/:id').length, 3, 'one request for each reference')
    assert.deepEqual(await axeViolations(), [])
  })

  test('BiscuitRecordList with no record says so, and has no title when none is given', async function (assert) {
    api()
    const { rendering, card } = show(specOf('BiscuitRecordList', { records: [] }))
    await rendering

    await card.emptyText.should.equal('No records.')
    await card.listTitle.should.be.null()
    assert.deepEqual(await axeViolations(), [])
  })

  // ───────────────────────────── BiscuitLinkedRecords ─────────────────────────────

  test('BiscuitLinkedRecords shows the linked records in groups by connector', async function (assert) {
    const hold = gate()
    const mocked = await mirror()
    await mocked.get('/biscuit/records/:connector/:type/:id/links').reply(async () => {
      await hold.wait
      return json({
        links: [
          link(message, issue),
          { from: refOf(issue), to: refOf(pull), relation: 'fixed-by', source: 'connector' },
          { from: refOf(issue), to: { connector: 'linear', type: 'issue', id: 'ENG-9' }, relation: 'mentions', source: 'key' },
        ],
      })
    })
    const { rendering, card } = show(specOf('BiscuitLinkedRecords', refOf(issue)))

    await card.isLoading.should.be.true()
    hold.open()
    await rendering

    await card.name.should.equal('BiscuitLinkedRecords')
    await card.listTitle.should.equal('Linked records')
    await card.groupNames.should.eql(['slack', 'github', 'linear'])
    await card.relations.should.eql(['mentions', 'fixed-by', 'mentions'])
    await card.linkedCount.should.equal(3)
    await card.recordKinds.should.eql(['message', 'work-item'])
    await card.record(1).title.should.equal('#7 Fix the build')
    await card.missingText.should.equal('No such record, or you cannot see it: linear issue ENG-9')
    assert.deepEqual(mocked.lastCall('GET /biscuit/records/:connector/:type/:id/links')?.params, {
      connector: 'github',
      type: 'issue',
      id: '42',
    })
    assert.deepEqual(await axeViolations(), [])
  })

  test('BiscuitLinkedRecords: no link, a title of the model, and an error', async function (assert) {
    let fail = false
    const mocked = await mirror()
    await mocked
      .get('/biscuit/records/:connector/:type/:id/links')
      .reply(() =>
        fail ? problem(problemOf(500, 'INTERNAL', 'The store is down.') as never) : json({ links: [] }),
      )
    const first = show(specOf('BiscuitLinkedRecords', { ...refOf(issue), title: XSS }))
    await first.rendering

    await first.card.listTitle.should.equal(XSS)
    await first.card.emptyText.should.equal('This record has no links.')
    await first.card.markupCount.should.equal(0)
    assert.strictEqual(flag(), undefined)
    assert.deepEqual(await axeViolations(), [])

    fail = true
    const second = show(specOf('BiscuitLinkedRecords', refOf(pull)))
    await second.rendering
    await second.card.loadError.should.include('Could not load the links. The store is down.')
    assert.deepEqual(await axeViolations(), [])
  })

  // ───────────────────────────── BiscuitConnectionStatus ─────────────────────────────

  test('BiscuitConnectionStatus shows the sync status panel of one connection', async function (assert) {
    const shown = connection({ status: 'backfill' })
    const mocked = api()
    await mocked.get('/biscuit/connections').reply(json({ connections: [connection({ id: 'conn-0' }), shown] }))
    await mocked
      .get('/biscuit/connections/:id')
      .reply(json({ connection: shown, sync: [syncState({ phase: 'backfill', records: 120 })] }))
    const { rendering, card } = show(specOf('BiscuitConnectionStatus', { connectionId: 'conn-1' }))
    await rendering

    await card.name.should.equal('BiscuitConnectionStatus')
    await card.hasSync.should.be.true()
    const panel = card.sync()
    await panel.status.should.equal('backfill')
    await panel.rowCount.should.equal(1)
    await panel.recordsOf('issues').should.equal('120')
    assert.strictEqual(mocked.lastCall('GET /biscuit/connections/:id')?.params.id, 'conn-1')
    assert.deepEqual(await axeViolations(), [])
  })

  test('BiscuitConnectionStatus says when there is no such connection', async function (assert) {
    const mocked = api()
    await mocked.get('/biscuit/connections').reply(json({ connections: [connection()] }))
    const { rendering, card } = show(specOf('BiscuitConnectionStatus', { connectionId: 'conn-other' }))
    await rendering

    await card.missingText.should.equal('No such connection, or you cannot see it.')
    await card.hasSync.should.be.false()
    assert.deepEqual(await axeViolations(), [])
    assert.strictEqual(mocked.calls('GET /biscuit/connections').length, 1)
  })

  test('BiscuitConnectionStatus shows an error when the connections do not load', async function (assert) {
    const mocked = api()
    await mocked
      .get('/biscuit/connections')
      .reply(problem(problemOf(500, 'INTERNAL', 'The store is down.') as never))
    const { rendering, card } = show(specOf('BiscuitConnectionStatus', { connectionId: 'conn-1' }))
    await rendering

    await card.loadError.should.include('Could not load the connection. The store is down.')
    await card.hasSync.should.be.false()
    assert.deepEqual(await axeViolations(), [])
  })
})
