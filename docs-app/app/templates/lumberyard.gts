import { Sample } from 'docs-app/components/example'
import ConnectorFacts from 'docs-app/components/connector-facts'
import source from '../../samples/connectors/lumberyard.ts?raw'

<template>
  <h1>Lumberyard</h1>
  <p class="lead">
    <code>@biscuit-ts/lumberyard</code>
    reads a Lumberyard knowledge base: its comment threads and its notes.
  </p>
  <div class="notice">
    <p>
      <strong>Lumberyard is read-only for machines.</strong>
      An agent token of Lumberyard only reads. So this connector only reads. It has four actions
      and no write.
    </p>
    <p>
      The facts are from the Lumberyard code at commit
      <code>1528a08</code>. Nobody ran this connector against a live Lumberyard server.
    </p>
  </div>

  <h2>What the host app must register</h2>
  <p>A Lumberyard server is self-hosted. There is no vendor app. The server must know the token.</p>
  <ol>
    <li>In the <code>server</code> directory of Lumberyard, run <code>npm run token -- &lt;name&gt;</code>. It prints a token.</li>
    <li>Add the printed entry to the variable <code>KB_API_TOKENS</code> of the server. Start the server again.</li>
    <li>Set <code>baseUrl</code> to the origin of the server. Set <code>org</code> to the slug of the team, when it has one.</li>
    <li>Paste the token as an install connection.</li>
  </ol>
  <Sample @file="connectors/lumberyard.ts" @source={{source}} />
  <p>
    A token that is not in
    <code>KB_API_TOKENS</code>
    gets a 401. The connector then answers
    <code>NEEDS_REAUTH</code>.
  </p>

  <ConnectorFacts @id="lumberyard" />
  <p>
    Two actions come from the contract of Lumberyard. Two are hand-made from the server code. The
    account of a connection is the host of the base URL: Lumberyard has no route that says who a
    token is.
  </p>

  <h2>Sync, and no webhooks</h2>
  <ul>
    <li>Each poll reads the full list. The lists have no "since" filter and no pages.</li>
    <li>The cost of a poll grows with the team.</li>
    <li>The default interval is 300 seconds. A change shows in the mirror after one interval at most.</li>
    <li>Lumberyard sends no webhooks. The connector has no webhook check.</li>
  </ul>

  <h2>What the connector cannot do today</h2>
  <ul>
    <li><strong>It cannot write.</strong> The server reads an agent token only for three GET routes.</li>
    <li>
      <strong>It cannot comment, resolve a thread or edit a note.</strong>
      Each of these is a write over a websocket that needs a browser session.
    </li>
    <li><strong>It cannot read the text of a note.</strong> The REST API gives the title and the status only.</li>
    <li>It cannot publish a note, and it cannot change the storage.</li>
    <li>It cannot learn who the token is.</li>
    <li>It reads one team only.</li>
    <li>It cannot see a delete of a thread or a note. Lumberyard cannot delete them.</li>
  </ul>
  <p>
    <strong>The scope is a label, not a permission of Lumberyard.</strong>
    Lumberyard gives access by the role of a member in the team. The agent token reads everything
    in the team. Your app decides what each of its users can see.
  </p>

  <h2>Not verified against the live service</h2>
  <ul>
    <li>Each request and each response. The tests use a fake server.</li>
    <li>The two hand-made actions. No contract describes their routes.</li>
    <li>
      The default app URL of the references. The Lumberyard contract calls that URL "planned".
    </li>
    <li>
      The contract itself in one point: the test allows
      <code>null</code>
      in a field where the contract does not.
    </li>
  </ul>
  <p class="next">Next: <a href="#/write-a-connector">Write a connector</a>.</p>
</template>
