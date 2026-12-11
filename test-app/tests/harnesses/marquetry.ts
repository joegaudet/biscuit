// The harnesses of the `@biscuit-ts/marquetry` tests: one class for the catalog components,
// one for the tool components and one for what `<Render>` of Marquetry reports.
//
// As in `./index.ts`, these harnesses use no decorator syntax.
import type { Spec } from '@ember-marquetry/core'
import {
  ComponentHarness,
  Harness,
  role,
  testId,
  type Query,
  type Selector,
} from '@harnessed-ts/core'
import { ApprovalCardHarness, RecordHarness, SyncStatusHarness } from './index.ts'

function host(target: abstract new (...args: never[]) => ComponentHarness, selector: Selector) {
  Harness({ host: selector })(target, {
    kind: 'class',
    name: target.name,
    addInitializer() {},
    metadata: {},
  })
}

const present = async (query: Query): Promise<boolean> => !(await query.isAbsent())
const squash = (value: string): string => value.replace(/\s+/g, ' ').trim()
const textOrNull = async (query: Query): Promise<string | null> =>
  (await query.isAbsent()) ? null : squash(await query.text())

/** A spec with one element: what a model writes for one component. */
export function specOf(type: string, props: object, more: Record<string, unknown> = {}): Spec {
  return { root: 'main', elements: { main: { type, props: { ...props }, ...more } }, state: {} }
}

/** The parts that a catalog component and a tool component share. */
abstract class BiscuitPartsHarness extends ComponentHarness {
  /** The views of the shared types inside. */
  records = () => this.childHarness(RecordHarness)
  recordCount = () => this.records().count()
  record = (index = 0) => this.records().nth(index)
  recordTitles = () => this.records().map(record => record.title())
  recordKinds = () => this.records().map(record => record.kind())

  approvals = () => this.childHarness(ApprovalCardHarness)
  approvalCount = () => this.approvals().count()
  approval = () => this.approvals().nth(0)

  isLoading = () => present(this.elementBy(testId('biscuit-loading')))
  loadingCount = () => this.elementBy(testId('biscuit-loading')).count()
  missingText = () => textOrNull(this.elementBy(testId('biscuit-missing')))
  missingCount = () => this.elementBy(testId('biscuit-missing')).count()
  loadError = () => textOrNull(this.elementBy(testId('biscuit-load-error')))
  retry = () => this.elementBy(role('button', { name: 'Try again' })).click()
  emptyText = () => textOrNull(this.elementBy(testId('biscuit-empty')))

  itemCount = () => this.elementBy(testId('biscuit-list-item')).count()
  /** The connector name of each group of linked records. */
  groupNames = () => this.elementBy(testId('biscuit-group-name')).texts()
  relations = () => this.elementBy(testId('biscuit-relation')).texts()
  linkedCount = () => this.elementBy(testId('biscuit-linked')).count()

  /** The count of elements that text of a service or of a model must never make. */
  markupCount = async () =>
    (await this.elementBy(role('img')).count()) + (await this.elementBy(role('link')).count())
  imageCount = () => this.elementBy(role('img')).count()
  linkCount = () => this.elementBy(role('link')).count()
  buttonNames = async () => (await this.elementBy(role('button')).texts()).map(squash)
}

/** One component of the Biscuit catalog, as `<Render>` shows it. */
export class BiscuitCardHarness extends BiscuitPartsHarness {
  /** The catalog name: `BiscuitRecordCard`, … */
  name = () => this.self.attribute('data-biscuit-card')
  /** The id of the spec element. `<Render>` sets it through `...attributes`. */
  elementId = () => this.self.attribute('data-test-mq-element')
  source = () => textOrNull(this.elementBy(testId('biscuit-source')))
  listTitle = () => textOrNull(this.elementBy(testId('biscuit-list-title')))
  sync = () => this.childHarness(SyncStatusHarness).nth(0)
  hasSync = async () => (await this.childHarness(SyncStatusHarness).count()) > 0
  text = async () => squash(await this.self.text())
}

/** One tool component of a chat. */
export class BiscuitToolHarness extends BiscuitPartsHarness {
  /** `records`, `record`, `links` or `action`. */
  kind = () => this.self.attribute('data-biscuit-tool')
  toolName = () => this.self.attribute('data-biscuit-tool-name')
  /** `running`, `asks`, `allowed`, `denied`, `error`, `pending`, `done` or `unknown`. */
  state = () => this.self.attribute('data-biscuit-tool-state')
  label = () => this.self.attribute('aria-label')
  summary = () => textOrNull(this.elementBy(testId('biscuit-tool-summary')))
  action = () => textOrNull(this.elementBy(testId('biscuit-tool-action')))
  runningText = () => textOrNull(this.elementBy(testId('biscuit-tool-running')))
  pendingText = () => textOrNull(this.elementBy(testId('biscuit-tool-pending')))
  deniedText = () => textOrNull(this.elementBy(testId('biscuit-tool-denied')))
  asksText = () => textOrNull(this.elementBy(testId('biscuit-tool-asks')))
  code = () => textOrNull(this.elementBy(testId('biscuit-tool-code')))
  codeText = () => textOrNull(this.elementBy(testId('biscuit-tool-code-text')))
  message = () => textOrNull(this.elementBy(testId('biscuit-tool-message')))
  errorRole = () => this.elementBy(testId('biscuit-tool-error')).attribute('role')
  isTruncated = () => present(this.elementBy(testId('biscuit-tool-truncated')))
  hasMore = () => present(this.elementBy(testId('biscuit-more')))
  snippets = () => this.elementBy(testId('biscuit-snippet')).texts()

  hasOutput = () => present(this.elementBy(testId('biscuit-tool-output')))
  /** `true` when the page shows the output. It is closed at first. */
  isOutputOpen = async () =>
    (await this.elementBy(testId('biscuit-tool-output')).attribute('open')) !== null
  outputLabel = async () =>
    squash(await this.elementBy(testId('biscuit-tool-output-label')).nth(0).text())
  openOutput = () => this.elementBy(testId('biscuit-tool-output-label')).nth(0).click()
  fieldNames = () =>
    this.elementBy(testId('biscuit-field')).map(field => field.attribute('data-biscuit-field'))
  field = async (name: string) => {
    const found = await this.elementBy(testId('biscuit-field')).filter(
      async part => (await part.attribute('data-biscuit-field')) === name,
    )
    const field = found[0]
    if (!field) throw new Error(`No field with the name "${name}".`)
    return (await field.text()).trim()
  }

  allow = () => this.elementBy(role('button', { name: 'Allow the call' })).click()
  deny = () => this.elementBy(role('button', { name: 'Do not allow' })).click()
}

/** What `<Render>` of Marquetry put in the page for the spec elements. */
export class MarquetryPageHarness extends ComponentHarness {
  /** The ids of the spec elements that rendered a component. */
  elements = () =>
    this.elementBy(testId('test-mq-element')).map(element =>
      element.attribute('data-test-mq-element'),
    )
  /** The ids of the spec elements that show the fallback of Marquetry. */
  fallbacks = () =>
    this.elementBy(testId('test-mq-fallback')).map(element =>
      element.attribute('data-test-mq-fallback'),
    )
  hasConfirm = () => present(this.elementBy(testId('test-mq-confirm')))
}

host(BiscuitCardHarness, testId('biscuit-card'))
host(BiscuitToolHarness, testId('biscuit-tool'))
host(MarquetryPageHarness, testId('mq-page'))
