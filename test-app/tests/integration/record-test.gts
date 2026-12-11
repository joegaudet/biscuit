import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { BiscuitEvent, BiscuitRecord, BiscuitWorkItem } from '@biscuit-ts/ember'
import type { CalendarEvent, WorkItem } from '@biscuit-ts/core'
import { RecordHarness } from 'test-app/tests/harnesses'
import { axeViolations } from 'test-app/tests/helpers/axe'
import { stored } from 'test-app/tests/helpers/fixtures'

const XSS = '<img src=x onerror="window.__biscuitXss = true">'

module('<BiscuitRecord>', function (hooks) {
  setupRenderingTest(hooks)

  test('a work item shows its key, title, state and labels', async function (assert) {
    const record = stored()
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('work-item')
    await view.title.should.equal('#42 The build fails on main')
    await view.key.should.equal('#42')
    await view.workState.should.equal('Open')
    await view.labels.should.eql(['bug'])
    await view.linkHref.should.equal('https://github.com/acme/app/issues/42')
    await view.linkRel.should.equal('noopener noreferrer')
    await view.linkTarget.should.equal('_blank')
    assert.deepEqual(await axeViolations(), [])
  })

  test('a work item shows the native state name when it differs', async function () {
    const record = stored({
      shared: {
        type: 'work-item',
        title: 'Ship it',
        state: 'in-progress',
        stateLabel: 'In review',
        kind: 'pull-request',
        body: 'Adds the feature.',
      },
    })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.workState.should.equal('In progress (In review)')
    await view.body.should.equal('Adds the feature.')
    await view.key.should.be.null()
  })

  test('a person shows the name, the handle and the bot mark', async function (assert) {
    const record = stored({
      type: 'user',
      id: 'u-7',
      url: 'https://github.com/hubot',
      shared: {
        type: 'person',
        name: 'Hubot',
        handle: '@hubot',
        email: 'hubot@example.test',
        // An address of the test page itself: the test makes no request to another host.
        avatarUrl: `${location.origin}/hubot.png`,
        bot: true,
      },
    })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('person')
    await view.title.should.equal('Hubot')
    await view.handle.should.equal('@hubot')
    await view.email.should.equal('hubot@example.test')
    await view.isBot.should.be.true()
    await view.hasAvatar.should.be.true()
    assert.deepEqual(await axeViolations(), [])
  })

  test('a message shows its body as text', async function (assert) {
    const record = stored({
      connector: 'slack',
      type: 'message',
      id: 'm-1',
      url: 'https://acme.slack.example.test/archives/C1/p1',
      shared: {
        type: 'message',
        body: `Look at this ${XSS}`,
        author: { connector: 'slack', type: 'user', id: 'U123' },
        sentAt: '2026-12-11T09:00:00.000Z',
      },
    })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('message')
    await view.body.should.equal(`Look at this ${XSS}`)
    await view.author.should.equal('U123')
    await view.time.should.equal('2026-12-11T09:00:00.000Z')
    await view.imageCount.should.equal(0)
    await view.linkRel.should.equal('noopener noreferrer')
    assert.strictEqual((window as unknown as { __biscuitXss?: boolean }).__biscuitXss, undefined)
    assert.deepEqual(await axeViolations(), [])
  })

  test('a thread shows its title, its container and the resolved mark', async function (assert) {
    const record = stored({
      connector: 'slack',
      type: 'thread',
      id: 't-1',
      url: undefined,
      shared: {
        type: 'thread',
        title: 'Deploy failed',
        container: '#ops',
        startedAt: '2026-12-10T08:00:00.000Z',
        resolved: true,
      },
    })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('thread')
    await view.title.should.equal('Deploy failed')
    await view.container.should.equal('In #ops')
    await view.isResolved.should.be.true()
    await view.hasLink.should.be.false()
    assert.deepEqual(await axeViolations(), [])
  })

  test('a repo shows its name, visibility and branch', async function (assert) {
    const record = stored({
      type: 'repo',
      id: 'r-1',
      url: 'https://github.com/acme/app',
      shared: {
        type: 'repo',
        name: 'app',
        fullName: 'acme/app',
        description: 'The app.',
        private: true,
        defaultBranch: 'main',
      },
    })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('repo')
    await view.title.should.equal('acme/app')
    await view.visibility.should.equal('Private')
    await view.branch.should.equal('Default branch: main')
    await view.description.should.equal('The app.')
    assert.deepEqual(await axeViolations(), [])
  })

  test('an event shows its time, status, place, call and people', async function (assert) {
    const record = stored({
      connector: 'cal',
      type: 'event',
      id: 'e-1',
      url: 'https://cal.example.test/e/1',
      shared: {
        type: 'event',
        title: `Planning ${XSS}`,
        description: 'Bring the numbers.',
        start: '2026-03-09T16:00:00Z',
        end: '2026-03-09T17:00:00Z',
        timeZone: 'America/Vancouver',
        status: 'tentative',
        transparency: 'busy',
        location: 'Room 4',
        meetingUrl: 'https://meet.example.test/abc',
        organizer: { name: 'Ada', email: 'ada@example.test' },
        attendees: [
          { name: 'Grace', response: 'accepted' },
          { email: 'linus@example.test', response: 'needs-action', role: 'optional' },
          { person: { connector: 'cal', type: 'contact', id: 'room-4' }, response: 'declined', role: 'resource' },
        ],
        recurrence: { rule: 'FREQ=WEEKLY;BYDAY=MO' },
      },
    })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('event')
    await view.title.should.equal(`Planning ${XSS}`)
    await view.start.should.equal('2026-03-09T16:00:00Z')
    await view.end.should.equal('2026-03-09T17:00:00Z')
    await view.eventStatus.should.equal('Tentative')
    await view.transparency.should.equal('Busy')
    await view.isAllDay.should.be.false()
    await view.repeats.should.be.true()
    await view.location.should.equal('Room 4')
    await view.meetingHref.should.equal('https://meet.example.test/abc')
    await view.organizer.should.equal('Organizer: Ada')
    await view.attendees.should.eql([
      'Grace (Accepted)',
      'linus@example.test (No answer, optional)',
      'room-4 (Declined, resource)',
    ])
    await view.body.should.equal('Bring the numbers.')
    await view.imageCount.should.equal(0)
    assert.strictEqual((window as unknown as { __biscuitXss?: boolean }).__biscuitXss, undefined)
    assert.deepEqual(await axeViolations(), [])
  })

  test('an all-day event with no title, and a call address that is not safe', async function (assert) {
    const event: CalendarEvent = {
      type: 'event',
      start: '2026-03-09',
      end: '2026-03-11',
      allDay: true,
      status: 'cancelled',
      transparency: 'free',
      meetingUrl: 'javascript:alert(1)',
    }
    await render(<template><BiscuitEvent @event={{event}} /></template>)
    const view = new RecordHarness(ember())

    await view.title.should.equal('Event')
    await view.isAllDay.should.be.true()
    await view.start.should.equal('2026-03-09')
    await view.end.should.equal('2026-03-11')
    await view.eventStatus.should.equal('Cancelled')
    await view.transparency.should.equal('Free')
    await view.repeats.should.be.false()
    await view.hasLink.should.be.false()
    await view.attendees.should.eql([])
    assert.deepEqual(await axeViolations(), [])
  })

  test('a record with no shared type gets a plain view', async function (assert) {
    const record = stored({ type: 'build', id: 'b-9', title: undefined, shared: undefined, connector: 'kiln' })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.kind.should.equal('other')
    await view.title.should.equal('build b-9')
    await view.type.should.equal('build')
    assert.deepEqual(await axeViolations(), [])
  })

  test('an address that is not http or https makes no link', async function () {
    const record = stored({ url: 'javascript:alert(1)' })
    await render(<template><BiscuitRecord @record={{record}} /></template>)
    const view = new RecordHarness(ember())

    await view.hasLink.should.be.false()
    await view.title.should.equal('#42 The build fails on main')
  })

  test('the view of one shared type works on its own', async function () {
    const item: WorkItem = { type: 'work-item', title: 'Fix the docs', state: 'done', kind: 'issue' }
    await render(
      <template><BiscuitWorkItem @item={{item}} @url="https://linear.example.test/ENG-1" class="row" /></template>,
    )
    const view = new RecordHarness(ember())

    await view.workState.should.equal('Done')
    await view.linkHref.should.equal('https://linear.example.test/ENG-1')
  })
})
