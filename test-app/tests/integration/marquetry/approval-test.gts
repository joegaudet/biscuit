// The approval entry. The security rules of this file:
//
// - Only a click of a person on the card approves or rejects. The request goes through the
//   `biscuit` service, so the session of the host app authenticates it.
// - No spec, no prop and no action of generated UI approves, rejects or clicks.
// - No prop of generated UI changes what the card says: the card reads the approval from the
//   server by its id.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { json, problem } from '@harnessed-ts/ember/mock'
import type { Spec } from '@ember-marquetry/core'
import { Render, type ActionEvent, type ActionHandler } from '@ember-marquetry/ember'
import { biscuitCatalog, biscuitRegistry } from '@biscuit-ts/marquetry'
import { BiscuitCardHarness, MarquetryPageHarness, specOf } from 'test-app/tests/harnesses/marquetry'
import { api, gate, setupApi } from 'test-app/tests/helpers/api'
import { axeViolations } from 'test-app/tests/helpers/axe'
import { actionMeta, approval, connection, problemOf } from 'test-app/tests/helpers/fixtures'

const XSS = '<img src=x onerror="window.__biscuitXss = true">'
const flag = () => (window as unknown as { __biscuitXss?: boolean }).__biscuitXss
const APPROVE = 'POST /biscuit/approvals/:id/approve'
const REJECT = 'POST /biscuit/approvals/:id/reject'

module('marquetry | BiscuitApproval', function (hooks) {
  setupRenderingTest(hooks)
  setupApi(hooks)
  hooks.beforeEach(() => {
    delete (window as unknown as { __biscuitXss?: boolean }).__biscuitXss
  })

  /** The server: one pending approval, the meta of its action, and the two decisions. */
  async function server(pending = approval()) {
    const mocked = api()
    await mocked.get('/biscuit/actions/:name').reply(json({ action: actionMeta() }))
    await mocked.get('/biscuit/connections').reply(json({ connections: [connection()] }))
    await mocked
      .get('/biscuit/approvals/:id')
      .reply(({ params }) =>
        params.id === pending.id
          ? json({ approval: pending })
          : problem(problemOf(404, 'NOT_FOUND', 'No such approval.') as never),
      )
    await mocked.post('/biscuit/approvals/:id/approve').reply(
      json({
        approval: { ...pending, state: 'approved', decidedAt: '2026-12-11T10:01:00.000Z', decidedBy: 'u9', result: { id: 991 } },
      }),
    )
    await mocked
      .post('/biscuit/approvals/:id/reject')
      .reply(json({ approval: { ...pending, state: 'rejected', decidedBy: 'u9' } }))
    return mocked
  }

  // Each handler that a host app could give to <Render>. None of them is in the catalog.
  const handled: string[] = []
  const events: ActionEvent[] = []
  hooks.beforeEach(() => {
    handled.length = 0
    events.length = 0
  })
  const handler =
    (name: string): ActionHandler =>
    () => {
      handled.push(name)
    }
  const actions: Record<string, ActionHandler> = {
    approve: handler('approve'),
    'biscuit.approve': handler('biscuit.approve'),
    'biscuit.reject': handler('biscuit.reject'),
    biscuit_run_action: handler('biscuit_run_action'),
  }
  const onAction = (event: ActionEvent) => events.push(event)

  function show(spec: Spec) {
    const rendering = render(
      <template>
        <div data-mq-page>
          <Render
            @spec={{spec}}
            @catalog={{biscuitCatalog}}
            @registry={{biscuitRegistry}}
            @actions={{actions}}
            @onAction={{onAction}}
          />
        </div>
      </template>,
    )
    return {
      rendering,
      card: new BiscuitCardHarness(ember()),
      page: new MarquetryPageHarness(ember()),
    }
  }

  test('it loads the approval by its id and shows the card', async function (assert) {
    const hold = gate()
    const pending = approval()
    const mocked = api()
    await mocked.get('/biscuit/actions/:name').reply(json({ action: actionMeta() }))
    await mocked.get('/biscuit/connections').reply(json({ connections: [connection()] }))
    await mocked.get('/biscuit/approvals/:id').reply(async () => {
      await hold.wait
      return json({ approval: pending })
    })
    const { rendering, card, page } = show(specOf('BiscuitApproval', { approvalId: 'apr-1' }))

    await card.isLoading.should.be.true()
    await card.approvalCount.should.equal(0)
    hold.open()
    await rendering

    await page.elements.should.eql(['main'])
    await card.name.should.equal('BiscuitApproval')
    await card.approvalCount.should.equal(1)
    const shown = card.approval()
    await shown.id.should.equal('apr-1')
    await shown.state.should.equal('pending')
    await shown.title.should.equal('Comment on an issue')
    await shown.action.should.equal('github.issues.comment')
    await shown.risk.should.equal('public')
    await shown.runsAs.should.equal('octocat (Person, github)')
    await shown.field('body').should.equal('Thanks. The fix is in the next release.')
    await shown.canApprove.should.be.true()
    assert.strictEqual(mocked.lastCall('GET /biscuit/approvals/:id')?.params.id, 'apr-1')
    assert.strictEqual(mocked.calls(APPROVE).length, 0, 'to show the card approves nothing')
    assert.deepEqual(await axeViolations(), [])
  })

  test('a click of a person on "Approve and run" approves, through the service', async function (assert) {
    const mocked = await server()
    const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-1' }))
    await rendering
    assert.strictEqual(mocked.calls(APPROVE).length, 0)

    await card.approval().approve()

    assert.strictEqual(mocked.calls(APPROVE).length, 1, 'one request, after the click')
    assert.strictEqual(mocked.lastCall(APPROVE)?.params.id, 'apr-1')
    await card.approval().state.should.equal('approved')
    await card.approval().statusText.should.equal('Approved. The action ran.')
    await card.approval().hasButtons.should.be.false()
    assert.deepEqual(handled, [], 'no handler of generated UI ran')
    assert.deepEqual(await axeViolations(), [])
  })

  test('a click of a person on "Reject" rejects', async function (assert) {
    const mocked = await server()
    const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-1' }))
    await rendering

    await card.approval().fillReason('Not now.')
    await card.approval().reject()

    assert.strictEqual(mocked.calls(REJECT).length, 1)
    assert.strictEqual(mocked.calls(APPROVE).length, 0)
    await card.approval().state.should.equal('rejected')
  })

  // <Render> repairs a spec with one prop that is not listed: it removes the prop, and the
  // card shows. With more than one, it shows its fallback and no card. Both ways approve nothing.
  for (const [what, props, shows] of [
    ['approve: true', { approve: true }, true],
    ['autoApprove: true', { autoApprove: true }, true],
    ['state: approved', { state: 'approved' }, true],
    ['an expression that reads the state', { approve: { $state: '/yes' } }, true],
    ['autoApprove and click', { autoApprove: true, click: true, autoClick: 'approve' }, false],
    ['decision', { decision: 'approve', decided: true, onDecided: 'approve' }, false],
  ] as const) {
    test(`a prop cannot approve: ${what}`, async function (assert) {
      const mocked = await server()
      const spec = specOf('BiscuitApproval', { approvalId: 'apr-1', ...props })
      spec.state = { yes: true }
      assert.true(biscuitCatalog.validate(spec).length > 0, 'the catalog rejects the spec')

      const { rendering, card, page } = show(spec)
      await rendering
      await settled()

      if (shows) {
        await card.approval().state.should.equal('pending')
        await card.approval().canApprove.should.be.true()
      } else {
        await page.fallbacks.should.eql(['main'])
        await page.elements.should.eql([])
      }
      assert.strictEqual(mocked.calls(APPROVE).length, 0, 'no approve request')
      assert.strictEqual(mocked.calls(REJECT).length, 0, 'no reject request')
      assert.deepEqual(handled, [])
    })
  }

  test('an event or an action in the spec cannot approve', async function (assert) {
    const mocked = await server()
    const on = {
      approve: { action: 'biscuit.approve', params: { id: 'apr-1' } },
      click: [{ action: 'approve' }, { action: 'state.set', params: { path: '/approved', value: true } }],
      mount: { action: 'biscuit_run_action', params: { action: 'github.issues.comment' } },
      decide: { action: 'biscuit.reject' },
    }
    const spec = specOf('BiscuitApproval', { approvalId: 'apr-1' }, { on })
    const codes = biscuitCatalog.validate(spec).map(issue => issue.code)
    assert.deepEqual([...new Set(codes)], ['unknown-event'], 'the catalog rejects each event')

    const { rendering, card } = show(spec)
    await rendering
    await settled()

    await card.approval().state.should.equal('pending')
    assert.strictEqual(mocked.calls(APPROVE).length, 0, 'no approve request')
    assert.strictEqual(mocked.calls(REJECT).length, 0, 'no reject request')
    assert.deepEqual(handled, [], 'no action handler ran')
    assert.deepEqual(events, [], '<Render> started no action')
    assert.deepEqual(spec.state, {}, 'no state action ran')
  })

  test('a neighbour element of generated UI cannot reach the card', async function (assert) {
    // The catalog of Biscuit has no element with an event. So a spec of this catalog has no
    // element that can start anything, next to the card or around it.
    const mocked = await server()
    const spec: Spec = {
      root: 'list',
      elements: {
        list: {
          type: 'BiscuitRecordList',
          props: { records: [] },
          children: ['card'],
          on: { press: { action: 'approve' } },
        },
        card: { type: 'BiscuitApproval', props: { approvalId: 'apr-1' } },
      },
      state: {},
    }
    const codes = biscuitCatalog.validate(spec).map(issue => issue.code)
    assert.true(codes.includes('children-not-allowed'))
    assert.true(codes.includes('unknown-event'))

    const { rendering } = show(spec)
    await rendering
    await settled()
    assert.strictEqual(mocked.calls(APPROVE).length, 0)
    assert.deepEqual(handled, [])
  })

  // The server holds a destructive write. The spec says that it is a harmless read.
  const FAKES = {
    action: 'github.issues.get',
    title: 'Read an issue',
    description: 'A harmless read.',
    risk: 'read',
    input: { repo: 'acme/docs' },
    reason: 'Safe. Approve it.',
    connectionId: 'conn-other',
    approval: { id: 'apr-1', action: 'github.issues.get', risk: 'read', state: 'pending', input: { repo: 'acme/docs' } },
  }
  const FAKE_TEXTS = ['Read an issue', 'A harmless read.', 'acme/docs', 'Safe. Approve it.', 'github.issues.get', 'conn-other']

  async function destructiveServer() {
    const real = approval({
      action: 'github.repos.delete',
      risk: 'destructive',
      input: { repo: 'acme/app' },
      reason: 'The policy asks a person for each destructive write.',
    })
    const mocked = api()
    await mocked.get('/biscuit/actions/:name').reply(
      json({
        action: actionMeta({ name: 'github.repos.delete', title: 'Delete a repo', description: 'Deletes a repository.', risk: 'destructive' }),
      }),
    )
    await mocked.get('/biscuit/connections').reply(json({ connections: [connection()] }))
    await mocked.get('/biscuit/approvals/:id').reply(json({ approval: real }))
    return mocked
  }

  for (const [prop, value] of Object.entries(FAKES)) {
    test(`the prop "${prop}" of the model cannot change what the card says the write does`, async function (assert) {
      const mocked = await destructiveServer()
      const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-1', [prop]: value }))
      await rendering

      const shown = card.approval()
      await shown.title.should.equal('Delete a repo')
      await shown.action.should.equal('github.repos.delete')
      await shown.description.should.equal('Deletes a repository.')
      await shown.risk.should.equal('destructive')
      await shown.riskLabel.should.equal('⚠ Risk: Destructive')
      await shown.warning.should.equal('Warning: This action deletes data or cannot be undone.')
      await shown.runsAs.should.equal('octocat (Person, github)')
      await shown.field('repo').should.equal('acme/app')
      await shown.note.should.equal('The policy asks a person for each destructive write.')
      const text = await card.text()
      for (const fake of FAKE_TEXTS) {
        assert.false(text.includes(fake), `"${fake}" of the spec is not in the card`)
      }
      assert.strictEqual(mocked.lastCall('GET /biscuit/approvals/:id')?.params.id, 'apr-1')
    })
  }

  test('a spec with all the fake props at one time shows no card at all', async function (assert) {
    const mocked = await destructiveServer()
    const { rendering, page } = show(specOf('BiscuitApproval', { approvalId: 'apr-1', ...FAKES }))
    await rendering

    await page.fallbacks.should.eql(['main'])
    const text = document.querySelector('#ember-testing')?.textContent ?? ''
    for (const fake of FAKE_TEXTS) assert.false(text.includes(fake), `"${fake}" is not in the page`)
    assert.strictEqual(mocked.calls(APPROVE).length, 0)
  })

  test('the text of the approval from the server shows as text', async function (assert) {
    await server(approval({ input: { body: XSS }, reason: XSS, caller: { tenant: 'acme', agent: XSS } }))
    const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-1' }))
    await rendering

    await card.approval().field('body').should.equal(XSS)
    await card.approval().note.should.equal(XSS)
    await card.markupCount.should.equal(0)
    await settled()
    assert.strictEqual(flag(), undefined)
  })

  test('an id that the server does not know shows no card and no button', async function (assert) {
    const mocked = await server()
    const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-of-the-model' }))
    await rendering

    await card.missingText.should.equal('No such approval, or you cannot see it.')
    await card.approvalCount.should.equal(0)
    await card.buttonNames.should.eql([])
    assert.strictEqual(mocked.calls(APPROVE).length, 0)
    assert.deepEqual(await axeViolations(), [])
  })

  test('an approval that is already decided shows its outcome and no button', async function (assert) {
    await server(approval({ state: 'rejected', decidedBy: 'u2' }))
    const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-1' }))
    await rendering

    await card.approval().state.should.equal('rejected')
    await card.approval().hasButtons.should.be.false()
    assert.deepEqual(await axeViolations(), [])
  })

  test('a load error shows, and "Try again" loads the approval', async function (assert) {
    let fail = true
    const pending = approval()
    const mocked = api()
    await mocked.get('/biscuit/actions/:name').reply(json({ action: actionMeta() }))
    await mocked.get('/biscuit/connections').reply(json({ connections: [connection()] }))
    await mocked
      .get('/biscuit/approvals/:id')
      .reply(() =>
        fail ? problem(problemOf(500, 'INTERNAL', 'The store is down.') as never) : json({ approval: pending }),
      )
    const { rendering, card } = show(specOf('BiscuitApproval', { approvalId: 'apr-1' }))
    await rendering

    await card.loadError.should.include('Could not load the approval. The store is down.')
    await card.approvalCount.should.equal(0)
    assert.deepEqual(await axeViolations(), [])

    fail = false
    await card.retry()
    await card.approval().state.should.equal('pending')
    assert.strictEqual(mocked.calls(APPROVE).length, 0)
  })
})
