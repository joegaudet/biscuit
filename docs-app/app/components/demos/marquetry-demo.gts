import type { Spec } from '@ember-marquetry/core'
import { Render } from '@ember-marquetry/ember'
import { biscuitCatalog, biscuitRegistry } from '@biscuit-ts/marquetry'

// What a model writes: the name of a catalog entry, and its props. Here the specs are fixed.
const element = (type: string, props: Record<string, unknown>): Spec => ({
  root: 'main',
  elements: { main: { type, props } },
  state: {},
})

const PULL_REQUEST = { connector: 'github', type: 'pull_request', id: 'acme/app#42' }

// A reference: the app loads the record through the API, so the policy of the host app applies.
const byReference = element('BiscuitRecordCard', PULL_REQUEST)

// The links of a record, read from the mirror.
const linked = element('BiscuitLinkedRecords', { ...PULL_REQUEST, title: 'Linked records' })

// Inline props: the model gives the content. The text is never markup.
const inline = element('BiscuitWorkItemCard', {
  connector: 'linear',
  kind: 'issue',
  key: 'ENG-42',
  title: 'A card from <b>inline</b> props',
  state: 'in-progress',
})

// A prop that the schema does not list is refused: the model cannot set the risk of a card.
const refused = element('BiscuitApproval', { approvalId: 'no-such-id', risk: 'read', action: 'x' })

<template>
  <div class="demo-records" data-marquetry-demo>
    <Render @spec={{byReference}} @catalog={{biscuitCatalog}} @registry={{biscuitRegistry}} />
    <Render @spec={{linked}} @catalog={{biscuitCatalog}} @registry={{biscuitRegistry}} />
    <Render @spec={{inline}} @catalog={{biscuitCatalog}} @registry={{biscuitRegistry}} />
    <div data-marquetry-refused>
      <Render @spec={{refused}} @catalog={{biscuitCatalog}} @registry={{biscuitRegistry}} />
    </div>
  </div>
</template>
