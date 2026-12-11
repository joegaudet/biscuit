// The two loaders of this addon: a record by its reference, and an approval by its id.
// Both read the web process through the `biscuit` service. The content that they show comes
// from the server, never from the props of generated UI.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { on } from '@ember/modifier'
import { isDestroying } from '@ember/destroyable'
import { waitForPromise } from '@ember/test-waiters'
import type { Approval, RecordRef } from '@biscuit-ts/core'
import { BiscuitApprovalCard, BiscuitRecord, record } from '@biscuit-ts/ember'
import type { BiscuitService, RecordResource } from '@biscuit-ts/ember'

/** One record of the mirror, loaded by its reference. */
export class RecordByRef extends Component<{
  Element: HTMLElement
  Args: { ref: RecordRef }
}> {
  readonly resource: RecordResource = record(this, () => {
    const { connector, type, id } = this.args.ref
    return { connector, type, id }
  })

  reload = (): void => {
    void this.resource.reload()
  }

  <template>
    {{#if this.resource.record}}
      <BiscuitRecord @record={{this.resource.record}} ...attributes />
    {{else if this.resource.error}}
      <div class="biscuit biscuit-state biscuit-state--error" role="alert" data-biscuit-load-error ...attributes>
        <p>Could not load the record. {{this.resource.error.message}}</p>
        <button type="button" class="biscuit-button" {{on "click" this.reload}}>Try again</button>
      </div>
    {{else if this.resource.isMissing}}
      <p class="biscuit biscuit-state biscuit-state--empty" data-biscuit-missing ...attributes>
        No such record, or you cannot see it:
        <span data-biscuit-ref>{{@ref.connector}} {{@ref.type}} {{@ref.id}}</span>
      </p>
    {{else}}
      <p class="biscuit biscuit-state biscuit-state--loading" data-biscuit-loading ...attributes>Loading the record…</p>
    {{/if}}
  </template>
}

type ApprovalState =
  | { readonly status: 'loading' }
  | { readonly status: 'loaded'; readonly approval: Approval }
  | { readonly status: 'missing' }
  | { readonly status: 'error'; readonly message: string }

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | undefined)?.status
  return Number.isInteger(status) ? (status as number) : undefined
}

function messageOf(error: unknown): string {
  const message = (error as { message?: unknown } | undefined)?.message
  return message === undefined || message === '' ? 'The request failed.' : String(message)
}

/**
 * The approval card of one approval id. The approval comes from `GET /approvals/:id`: the
 * action, the input, the risk and the connection are what the server holds. The card of
 * `@biscuit-ts/ember` then decides with `biscuit.approve` and `biscuit.reject`, on a click.
 *
 * This component takes the id and nothing else. Make a new one for a new id.
 */
export class ApprovalById extends Component<{
  Element: HTMLElement
  Args: { id: string; onDecided?: (approval: Approval) => void }
}> {
  @service declare biscuit: BiscuitService

  @tracked state: ApprovalState = { status: 'loading' }
  private request = 0

  constructor(owner: unknown, args: { id: string }) {
    super(owner as never, args)
    void this.load()
  }

  get approval(): Approval | undefined {
    return this.state.status === 'loaded' ? this.state.approval : undefined
  }

  get isMissing(): boolean {
    return this.state.status === 'missing'
  }

  get error(): string {
    return this.state.status === 'error' ? this.state.message : ''
  }

  private async load(): Promise<void> {
    const request = ++this.request
    let next: ApprovalState
    try {
      const approval = await waitForPromise(this.biscuit.client.approvals.get(this.args.id))
      next = { status: 'loaded', approval }
    } catch (error) {
      next =
        statusOf(error) === 404
          ? { status: 'missing' }
          : { status: 'error', message: messageOf(error) }
    }
    if (request === this.request && !isDestroying(this)) this.state = next
  }

  reload = (): void => {
    this.state = { status: 'loading' }
    void this.load()
  }

  <template>
    {{#if this.approval}}
      <BiscuitApprovalCard @approval={{this.approval}} @onDecided={{@onDecided}} ...attributes />
    {{else if this.isMissing}}
      <p class="biscuit biscuit-state biscuit-state--empty" data-biscuit-missing ...attributes>
        No such approval, or you cannot see it.
      </p>
    {{else if this.error}}
      <div class="biscuit biscuit-state biscuit-state--error" role="alert" data-biscuit-load-error ...attributes>
        <p>Could not load the approval. {{this.error}}</p>
        <button type="button" class="biscuit-button" {{on "click" this.reload}}>Try again</button>
      </div>
    {{else}}
      <p class="biscuit biscuit-state biscuit-state--loading" data-biscuit-loading ...attributes>Loading the approval…</p>
    {{/if}}
  </template>
}
