import { module, test } from 'qunit'
import { entriesOf } from 'docs-app/guide-palette'

const PAGE = `import LightDemo from 'docs-app/components/demos/light-demo'

<template>
  <h1>States</h1>
  <p>
    States are values of a <code>State</code> enum.
  </p>
  <pre><code class="language-typescript">class Light extends State&lt;Crossing&gt; &lbrace;
  <h2>not a heading</h2>
&rbrace;</code></pre>
  <h2>Prefer <code>aria-busy</code> over a spinner</h2>
  <p>A <a href="#">link</a> &amp; {{this.value}} text.</p>
  <h3>Final states</h3>
  <LightDemo />
</template>`

module('Unit | guide palette', function () {
  test('a page gives one entry, and each h2 and h3 one more', function (assert) {
    assert.deepEqual(entriesOf('states', PAGE), [
      { id: 'states', title: 'States', page: 'States', text: 'States are values of a State enum.' },
      {
        id: 'states#prefer-aria-busy-over-a-spinner',
        title: 'Prefer aria-busy over a spinner',
        page: 'States',
        text: 'A link & text.',
      },
      { id: 'states#final-states', title: 'Final states', page: 'States', text: '' },
    ])
  })

  test('a heading that a page repeats gets a new anchor, as GitHub gives it', function (assert) {
    const page = '<template><h1>Flags</h1><h2>Setup</h2><h2>Setup</h2><h3>Setup</h3></template>'
    assert.deepEqual(
      entriesOf('flags', page).map(entry => entry.id),
      ['flags', 'flags#setup', 'flags#setup-1', 'flags#setup-2'],
    )
  })
})
