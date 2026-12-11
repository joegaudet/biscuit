import Component from '@glimmer/component'
import { tracked } from '@glimmer/tracking'
import { on } from '@ember/modifier'
import { service } from '@ember/service'
import type { Approval } from '@biscuit-ts/core'
import { BiscuitApprovals } from '@biscuit-ts/ember'
import type { BiscuitService } from '@biscuit-ts/ember'

export default class ApprovalsDemo extends Component {
  @service declare biscuit: BiscuitService
  @tracked note = 'No write waits.'

  // The policy of the host app answers "ask" for a `public` action. So `run` gives `pending`.
  ask = async (): Promise<void> => {
    const result = await this.biscuit.run('slack.chat.postMessage', {
      channel: 'C0RELEASES',
      text: 'The release is ready.',
    })
    this.note = result.status === 'pending' ? 'One write waits for you.' : 'The write ran.'
  }

  decided = (approval: Approval): void => {
    this.note = `The approval is ${approval.state}.`
  }

  <template>
    <button type="button" {{on "click" this.ask}} data-approvals-ask>Ask to post a message</button>
    <p class="demo-note" role="status" data-approvals-note>{{this.note}}</p>
    <BiscuitApprovals @onDecided={{this.decided}} />
  </template>
}
