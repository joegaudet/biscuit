import Component from '@glimmer/component'
import { BiscuitSyncStatus, connections } from '@biscuit-ts/ember'

export default class SyncStatusDemo extends Component {
  all = connections(this)

  get github() {
    return this.all.connections.find(connection => connection.connector === 'github')
  }

  <template>
    {{#if this.github}}
      {{! 0: read one time. The default reads each 5 seconds. }}
      <BiscuitSyncStatus @connection={{this.github}} @pollMs={{0}} />
    {{else}}
      <p role="status">Loading the connections…</p>
    {{/if}}
  </template>
}
