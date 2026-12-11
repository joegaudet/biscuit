// The harnesses of the test-app tests: one class for each component of `@biscuit-ts/ember`.
// The test helper sets `testIdAttribute: 'data-*'`: `testId('biscuit-approval')` finds an
// element with the attribute `data-biscuit-approval`.
//
// The test-app typechecks with legacy decorators (`@tracked`, `@service`), and the harnessed
// decorators are standard decorators. So these harnesses use no decorator syntax: `host` calls
// `Harness` as a function, and each harness finds its parts with `elementBy`.
import {
  ComponentHarness,
  Harness,
  label,
  role,
  testId,
  text,
  type Query,
  type Selector,
} from '@harnessed-ts/core'

/** `@Harness({ host: selector })` on `target`, as a function call. */
function host(target: abstract new (...args: never[]) => ComponentHarness, selector: Selector) {
  Harness({ host: selector })(target, {
    kind: 'class',
    name: target.name,
    addInitializer() {},
    metadata: {},
  })
}

const present = async (query: Query): Promise<boolean> => !(await query.isAbsent())
const textOrNull = async (query: Query): Promise<string | null> =>
  (await query.isAbsent()) ? null : (await query.text()).trim()

/**
 * The accessible name, or else the text, of the element that has the focus. The harness API
 * has no focus query, so this reads the document. These tests run in the page.
 */
export function focusedName(): string {
  const element = document.activeElement
  if (!element || element === document.body) return ''
  return (
    element.getAttribute('aria-label') ??
    element.getAttribute('data-biscuit-outcome') ??
    (element.textContent ?? '').trim()
  )
}

// ───────────────────────────── <BiscuitConnect> ─────────────────────────────

/** One connection in the connect flow. */
export class ConnectionRowHarness extends ComponentHarness {
  account = () => this.elementBy(testId('biscuit-account')).text()
  kind = () => this.elementBy(testId('biscuit-kind')).text()
  status = () => this.elementBy(testId('biscuit-status')).text()
  canReconnect = () => present(this.elementBy(role('button', { name: /^Reconnect / })))
  reconnect = () => this.elementBy(role('button', { name: /^Reconnect / })).click()
  canRemove = () => present(this.elementBy(role('button', { name: /^Remove / })))
  remove = () => this.elementBy(role('button', { name: /^Remove / })).click()
  isConfirming = () => present(this.elementBy(role('group')))
  confirmText = () => this.elementBy(testId('biscuit-confirm')).text()
  confirmRemove = () => this.elementBy(role('button', { name: 'Yes, remove' })).click()
  cancelRemove = () => this.elementBy(role('button', { name: 'Cancel' })).click()
}

/** `<BiscuitConnect>`: the connect flow. */
export class ConnectHarness extends ComponentHarness {
  title = () => this.elementBy(role('heading', { level: 2 })).text()
  notice = () => this.elementBy(testId('biscuit-notice')).text()
  failure = () => this.elementBy(testId('biscuit-failure')).text()
  isLoading = () => present(this.elementBy(testId('biscuit-loading')))
  loadingText = () => textOrNull(this.elementBy(testId('biscuit-loading')))
  isEmpty = () => present(this.elementBy(testId('biscuit-empty')))
  emptyText = () => textOrNull(this.elementBy(testId('biscuit-empty')))
  loadError = () => textOrNull(this.elementBy(testId('biscuit-load-error')))
  retry = () => this.elementBy(role('button', { name: 'Try again' })).click()

  connectorNames = () => this.elementBy(role('heading', { level: 3 })).texts()
  /** The text of each button that starts a redirect flow. */
  startOptions = () => this.elementBy(testId('biscuit-start')).texts()
  /** The name of each pasted-token form. */
  tokenOptions = () =>
    this.elementBy(role('form')).map(async form => (await form.attribute('aria-label')) ?? '')
  /** The note of each auth kind that only an administrator sets up. */
  managedNotes = () => this.elementBy(testId('biscuit-managed')).texts()
  notConnectedCount = () => this.elementBy(testId('biscuit-none')).count()

  /** Starts the redirect flow: `connect('GitHub', 'person')`. */
  connect = (connector: string, kind = 'person') =>
    this.elementBy(role('button', { name: `Connect ${connector} as a ${kind}` })).click()
  canConnect = (connector: string, kind = 'person') =>
    this.elementBy(role('button', { name: `Connect ${connector} as a ${kind}` })).isEnabled()
  fillToken = (connector: string, value: string) =>
    this.elementBy(label(new RegExp(`^${connector}: `))).fill(value)
  tokenValue = (connector: string) =>
    this.elementBy(label(new RegExp(`^${connector}: `))).inputValue()
  tokenInputType = (connector: string) =>
    this.elementBy(label(new RegExp(`^${connector}: `))).attribute('type')
  submitToken = (connector: string) =>
    this.elementBy(
      role('button', { name: new RegExp(`^Connect ${connector} with a token`) }),
    ).click()

  connections = () => this.childHarness(ConnectionRowHarness)
  connectionCount = () => this.connections().count()
  /** The row of the connection with this account label. */
  connection = async (account: string): Promise<ConnectionRowHarness> => {
    const rows = await this.connections().filter(async row => (await row.account()) === account)
    const row = rows[0]
    if (!row) throw new Error(`No connection with the account "${account}".`)
    return row
  }
  accounts = () => this.connections().map(row => row.account())
}

// ───────────────────────────── <BiscuitSyncStatus> ─────────────────────────────

/** One sync resource in the sync status panel. */
export class SyncRowHarness extends ComponentHarness {
  name = () => this.self.attribute('data-biscuit-resource')
  phase = () => this.elementBy(testId('biscuit-phase')).text()
  records = () => this.elementBy(testId('biscuit-records')).text()
  issueKind = () => this.self.attribute('data-biscuit-issue')
  issueText = async () =>
    (await this.elementBy(testId('biscuit-issue-text')).text()).replace(/\s+/g, ' ').trim()
  lastRun = async () =>
    (await present(this.elementBy(testId('biscuit-last-run'))))
      ? this.elementBy(testId('biscuit-last-run')).attribute('datetime')
      : null
  nextRun = async () =>
    (await present(this.elementBy(testId('biscuit-next-run'))))
      ? this.elementBy(testId('biscuit-next-run')).attribute('datetime')
      : null
  waitUntil = async () =>
    (await present(this.elementBy(testId('biscuit-wait-until'))))
      ? this.elementBy(testId('biscuit-wait-until')).attribute('datetime')
      : null
}

/** `<BiscuitSyncStatus>`: the sync status panel. */
export class SyncStatusHarness extends ComponentHarness {
  status = () => this.self.attribute('data-biscuit-sync')
  stateText = async () =>
    (await this.elementBy(testId('biscuit-state')).text()).replace(/\s+/g, ' ').trim()
  stateRole = () => this.elementBy(testId('biscuit-state')).attribute('role')
  /** The label of each state of the lifecycle, in order. */
  steps = () => this.elementBy(testId('biscuit-step')).texts()
  stepValues = () =>
    this.elementBy(testId('biscuit-step')).map(step => step.attribute('data-biscuit-step'))
  /** The states that are marked as the current step. */
  currentSteps = async () => {
    const marked = await this.elementBy(testId('biscuit-step')).filter(
      async step => (await step.attribute('aria-current')) === 'step',
    )
    return Promise.all(marked.map(step => step.attribute('data-biscuit-step')))
  }
  isLoading = () => present(this.elementBy(testId('biscuit-loading')))
  isEmpty = () => present(this.elementBy(testId('biscuit-empty')))
  emptyText = () => textOrNull(this.elementBy(testId('biscuit-empty')))
  loadError = () => textOrNull(this.elementBy(testId('biscuit-load-error')))
  retry = () => this.elementBy(role('button', { name: 'Try again' })).click()
  refresh = () => this.elementBy(role('button', { name: 'Refresh' })).click()
  rows = () => this.childHarness(SyncRowHarness)
  rowCount = () => this.rows().count()
  row = async (name: string): Promise<SyncRowHarness> => {
    const rows = await this.rows().filter(async row => (await row.name()) === name)
    const row = rows[0]
    if (!row) throw new Error(`No sync resource with the name "${name}".`)
    return row
  }
  recordsOf = async (name: string) => (await this.row(name)).records()
  recordCount = async (name: string) => Number(await this.recordsOf(name))
  hasBackfill = () => present(this.elementBy(testId('biscuit-backfill')))
  backfillText = () => textOrNull(this.elementBy(testId('biscuit-backfill-text')))
  hasProgressBar = () => present(this.elementBy(role('progressbar')))
  progressValue = () => this.elementBy(role('progressbar')).attribute('value')
  polling = () => this.elementBy(testId('biscuit-polling')).attribute('data-biscuit-polling')
  pollingText = async () =>
    (await this.elementBy(testId('biscuit-polling')).text()).replace(/\s+/g, ' ').trim()
}

// ───────────────────────────── <BiscuitApprovalCard>, <BiscuitApprovals> ─────────────────────────────

/** `<BiscuitApprovalCard>`: one write that waits for a person. */
export class ApprovalCardHarness extends ComponentHarness {
  /** The one element with `data-<id>="<name>"`. `undefined` when there is none. */
  private named = async (id: string, name: string): Promise<Query | undefined> => {
    const found = await this.elementBy(testId(id)).filter(
      async part => (await part.attribute(`data-${id}`)) === name,
    )
    return found[0]
  }

  id = () => this.self.attribute('data-biscuit-approval')
  state = () => this.self.attribute('data-biscuit-state')
  risk = () => this.self.attribute('data-biscuit-risk')
  title = async () => (await this.elementBy(role('heading', { level: 3 })).text()).trim()
  action = () => this.elementBy(testId('biscuit-action')).text()
  description = () => textOrNull(this.elementBy(testId('biscuit-description')))
  riskLabel = async () =>
    (await this.elementBy(testId('biscuit-risk-label')).text()).replace(/\s+/g, ' ').trim()
  warning = async () =>
    (await textOrNull(this.elementBy(testId('biscuit-warning'))))?.replace(/\s+/g, ' ') ?? null
  runsAs = () => this.elementBy(testId('biscuit-runs-as')).text()
  /** `user`, `install` or `unknown`. */
  runsAsKind = () => this.elementBy(testId('biscuit-runs-as')).attribute('data-biscuit-runs-as')
  askedBy = () => this.elementBy(testId('biscuit-asked-by')).text()
  note = () => textOrNull(this.elementBy(testId('biscuit-reason')))
  hasNoInput = () => present(this.elementBy(testId('biscuit-no-input')))

  fieldNames = () =>
    this.elementBy(testId('biscuit-field')).map(field => field.attribute('data-biscuit-field'))
  /** The whole text of a field, as the page holds it. */
  field = async (name: string) => {
    const field = await this.named('biscuit-field', name)
    if (!field) throw new Error(`No field with the name "${name}".`)
    return (await field.text()).trim()
  }
  /** The short text of a long field. `null` for a field that is not collapsed. */
  previewOf = async (name: string) => {
    const preview = await this.named('biscuit-preview', name)
    return preview ? preview.text() : null
  }
  /** `true` when the page shows the full text of a long field. */
  showsFull = async (name: string) => {
    const more = await this.named('biscuit-more', name)
    return more ? (await more.attribute('open')) !== null : false
  }
  fullText = async (name: string) => {
    const full = await this.named('biscuit-full', name)
    return full ? full.text() : null
  }
  expand = (name: string) =>
    this.elementBy(text(new RegExp(`^Show the full value of ${name} `))).click()
  /** The count of elements that service text must never make: images, links and scripts. */
  markupCount = async () =>
    (await this.elementBy(role('img')).count()) + (await this.elementBy(role('link')).count())

  realText = () => textOrNull(this.elementBy(testId('biscuit-real')))
  hasButtons = () => present(this.elementBy(role('button', { name: 'Approve and run' })))
  canApprove = () => this.elementBy(role('button', { name: 'Approve and run' })).isEnabled()
  canReject = () => this.elementBy(role('button', { name: 'Reject' })).isEnabled()
  approve = () => this.elementBy(role('button', { name: 'Approve and run' })).click()
  /** Two clicks with no wait between them. The second one can find a disabled button. */
  approveTwice = async () => {
    const button = this.elementBy(role('button', { name: 'Approve and run' }))
    await Promise.all([button.click(), button.click().catch(() => undefined)])
  }
  reject = () => this.elementBy(role('button', { name: 'Reject' })).click()
  fillReason = (reason: string) =>
    this.elementBy(label('Reason for a rejection (optional)')).fill(reason)
  statusText = () => this.elementBy(testId('biscuit-status-text')).text()
  statusRole = () => this.elementBy(testId('biscuit-status-text')).attribute('role')
  error = () => this.elementBy(testId('biscuit-error')).text()
  outcome = async () =>
    (await present(this.elementBy(testId('biscuit-outcome'))))
      ? this.elementBy(testId('biscuit-outcome')).attribute('data-biscuit-outcome')
      : null
  outcomeError = () => textOrNull(this.elementBy(testId('biscuit-outcome-error')))
  decidedBy = () => textOrNull(this.elementBy(testId('biscuit-decided-by')))
  resultText = async () =>
    (await textOrNull(this.elementBy(testId('biscuit-result'))))?.replace(/\s+/g, ' ') ?? null
}

/** `<BiscuitApprovals>`: the list of approvals. */
export class ApprovalsHarness extends ComponentHarness {
  title = () => this.elementBy(role('heading', { level: 2 })).text()
  isLoading = () => present(this.elementBy(testId('biscuit-loading')))
  isEmpty = () => present(this.elementBy(testId('biscuit-empty')))
  emptyText = () => textOrNull(this.elementBy(testId('biscuit-empty')))
  loadError = () => textOrNull(this.elementBy(testId('biscuit-load-error')))
  retry = () => this.elementBy(role('button', { name: 'Try again' })).click()
  cards = () => this.childHarness(ApprovalCardHarness)
  count = () => this.cards().count()
  ids = () => this.cards().map(card => card.id())
  card = (index: number) => this.cards().nth(index)
}

// ───────────────────────────── <BiscuitRecord> ─────────────────────────────

/** `<BiscuitRecord>` and the view of each shared type. */
export class RecordHarness extends ComponentHarness {
  private part = (id: string) => textOrNull(this.elementBy(testId(id)))

  /** `person`, `message`, `thread`, `work-item`, `repo`, `event` or `other`. */
  kind = () => this.self.attribute('data-biscuit-record')
  title = async () =>
    ((await this.part('biscuit-title')) ?? '')
      .replace('(opens in a new tab)', '')
      .replace(/\s+/g, ' ')
      .trim()
  hasLink = () => present(this.elementBy(role('link')))
  linkHref = () => this.elementBy(role('link')).attribute('href')
  linkRel = () => this.elementBy(role('link')).attribute('rel')
  linkTarget = () => this.elementBy(role('link')).attribute('target')
  hasAvatar = () => present(this.elementBy(testId('biscuit-avatar')))
  handle = () => this.part('biscuit-handle')
  email = () => this.part('biscuit-email')
  isBot = () => present(this.elementBy(testId('biscuit-bot')))
  body = () => this.part('biscuit-body')
  author = () => this.part('biscuit-author')
  time = async () =>
    (await present(this.elementBy(testId('biscuit-time'))))
      ? this.elementBy(testId('biscuit-time')).attribute('datetime')
      : null
  container = () => this.part('biscuit-container')
  isResolved = () => present(this.elementBy(testId('biscuit-resolved')))
  key = () => this.part('biscuit-key')
  workState = () => this.part('biscuit-work-state')
  labels = () => this.elementBy(testId('biscuit-label')).texts()
  visibility = () => this.part('biscuit-visibility')
  branch = () => this.part('biscuit-branch')
  description = () => this.part('biscuit-description')
  type = () => this.part('biscuit-type')
  /** The `datetime` of the start of an event: a time, a date or a floating time. */
  start = () => this.elementBy(testId('biscuit-start')).attribute('datetime')
  end = () => this.elementBy(testId('biscuit-end')).attribute('datetime')
  isAllDay = () => present(this.elementBy(testId('biscuit-all-day')))
  eventStatus = () => this.part('biscuit-event-status')
  transparency = () => this.part('biscuit-transparency')
  repeats = () => present(this.elementBy(testId('biscuit-repeats')))
  location = () => this.part('biscuit-location')
  meetingHref = () => this.elementBy(testId('biscuit-meeting')).attribute('href')
  organizer = () => this.part('biscuit-organizer')
  attendees = async () =>
    (await this.elementBy(testId('biscuit-attendee')).texts()).map(text =>
      text.replace(/\s+/g, ' ').trim(),
    )
  /** The count of images and scripts inside. Service text must never make one. */
  imageCount = () => this.elementBy(role('img')).count()
}

host(ConnectionRowHarness, testId('biscuit-connection'))
host(ConnectHarness, testId('biscuit-connect'))
host(SyncRowHarness, testId('biscuit-resource'))
host(SyncStatusHarness, testId('biscuit-sync'))
host(ApprovalCardHarness, testId('biscuit-approval'))
host(ApprovalsHarness, testId('biscuit-approvals'))
host(RecordHarness, testId('biscuit-record'))
