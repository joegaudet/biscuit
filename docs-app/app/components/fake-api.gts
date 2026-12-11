// Starts the in-page API for the live examples of a page, then yields.
// The runtime loads with the page that uses it, not with the guide.
import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { service } from '@ember/service'
import { waitForPromise } from '@ember/test-waiters'
import type { BiscuitService } from '@biscuit-ts/ember'
import type { Backend } from '../../lib/fake/backend'

export default class FakeApi extends Component<{ Blocks: { default: [backend: Backend] } }> {
  @service declare biscuit: BiscuitService
  @tracked backend: Backend | undefined
  @tracked failure = ''

  constructor(owner: unknown, args: object) {
    super(owner as never, args)
    void this.start()
  }

  start = async (): Promise<void> => {
    try {
      const { createEmberBackend, API_URL } = await waitForPromise(
        import('../../lib/fake/ember-backend'),
      )
      const backend = await waitForPromise(createEmberBackend())
      if (this.isDestroying) return
      this.biscuit.configure({ baseUrl: API_URL, fetch: backend.fetch })
      this.backend = backend
    } catch (error) {
      this.failure = `The in-page API did not start: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  <template>
    {{#if this.backend}}
      {{yield this.backend}}
    {{else}}
      <p role="status" data-fake-api-status>
        {{if this.failure this.failure "Starting the Biscuit runtime in the page…"}}
      </p>
    {{/if}}
  </template>
}
