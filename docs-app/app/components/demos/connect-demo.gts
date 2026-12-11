import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { BiscuitConnect } from '@biscuit-ts/ember'

export default class ConnectDemo extends Component {
  @tracked note = ''

  // A real app leaves this out: the default sends the browser to the service.
  navigate = (url: string): void => {
    this.note = `The browser would now go to ${url}`
  }

  connected = (connectionId: string, connector: string): void => {
    this.note = `Connected ${connector}: connection ${connectionId}`
  }

  <template>
    <BiscuitConnect @navigate={{this.navigate}} @onConnected={{this.connected}} />
    {{#if this.note}}
      <p class="demo-note" role="status" data-connect-note>{{this.note}}</p>
    {{/if}}
  </template>
}
