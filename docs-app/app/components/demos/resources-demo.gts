import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { service } from '@ember/service'
import { BiscuitRecord, links, query } from '@biscuit-ts/ember'
import type { BiscuitService } from '@biscuit-ts/ember'

const PULL_REQUEST = { connector: 'github', type: 'pull_request', id: 'acme/app#42' }

export default class ResourcesDemo extends Component {
  @service declare biscuit: BiscuitService
  @tracked text = ''

  // The thunk reads tracked state. A change starts a new request on the next read.
  found = query(this, () => ({ ...(this.text ? { search: this.text } : {}), limit: 10 }))
  related = links(this, () => PULL_REQUEST)

  search = (event: Event): void => {
    this.text = (event.target as HTMLInputElement).value
  }

  <template>
    <label>
      Search the mirror
      <input type="search" value={{this.text}} placeholder="webhook" {{on "input" this.search}} data-resources-search />
    </label>
    <p role="status" data-resources-count>
      {{#if this.found.isLoading}}Loading…{{else}}{{this.found.records.length}} records{{/if}}
    </p>
    <ul class="demo-records" data-resources-records>
      {{#each this.found.records as |record|}}
        <li><BiscuitRecord @record={{record}} /></li>
      {{/each}}
    </ul>
    <p data-resources-links>
      Links of the pull request:
      {{#each this.related.links as |link|}}
        <code>{{link.from.connector}} {{link.from.type}} — {{link.relation}} → {{link.to.id}}</code>
      {{else}}
        none
      {{/each}}
    </p>
  </template>
}
