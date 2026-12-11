import { Sample } from 'docs-app/components/example'
import ConnectorFacts from 'docs-app/components/connector-facts'
import source from '../../samples/connectors/kiln.ts?raw'

<template>
  <h1>Kiln</h1>
  <p class="lead">
    <code>@biscuit-ts/kiln</code>
    is a read-only view over GitHub.
  </p>
  <div class="notice">
    <p>
      <strong>Kiln has no data API today.</strong>
      Kiln is a review app for stacks of GitHub pull requests. Its apps call GitHub directly. Its
      only server is an auth worker that stores nothing. Kiln has no API token of its own and it
      sends no event.
    </p>
    <p>
      So this connector reads GitHub through the model of Kiln: stacks of pull requests, and the
      plan items of
      <code>links.json</code>.
      <strong>It has no writes.</strong>
      Nothing here ran against GitHub.
    </p>
  </div>

  <h2>What the host app must register</h2>
  <p>
    Nothing at Kiln: Kiln has no developer program. Register an app
    <strong>at GitHub</strong>, as for the GitHub connector. One GitHub App can serve both
    connectors.
  </p>
  <ul>
    <li>Callback URL: the <code>callbackUrl</code> of <code>kiln</code> in <code>GET /biscuit/connectors</code>.</li>
    <li>Webhook: none for this connector.</li>
    <li>Repository permissions, each read: Metadata, Pull requests, Contents, Checks and Commit statuses.</li>
    <li>The runtime reads the secrets for the connector id <code>kiln</code>, not <code>github</code>.</li>
  </ul>

  <ConnectorFacts @id="kiln" />
  <p>
    Each of the five actions has the risk
    <code>read</code>. Each one sends GraphQL queries to GitHub. There is no install kind: the
    lists of Kiln search for the pull requests of a person.
  </p>

  <h2>Two connections to GitHub</h2>
  <p>
    <code>kiln</code>
    is a connector of its own, and its connections hold GitHub credentials. A tenant that uses
    both connectors holds two connections to GitHub. The person connects two times, or the host
    app pastes one token into both.
  </p>
  <Sample @file="connectors/kiln.ts" @source={{source}} />
  <p>
    A stack record names its pull requests by URL. So the link pass writes a link from the stack
    to each pull request of the GitHub connector. This needs the GitHub connector in the same
    runtime.
  </p>

  <h2>Sync, and no webhooks</h2>
  <ul>
    <li>Two resources poll GitHub: <code>stacks</code> each 5 minutes, and <code>links</code> each 15 minutes.</li>
    <li>Each pass derives each record again and returns one page. There is no backfill bound.</li>
    <li>A record that is gone gets a delete on the next poll.</li>
    <li>There are no webhooks. Kiln sends no event. The GitHub webhooks go to the GitHub connector.</li>
    <li>The package README shows how to start a sync when the GitHub connector sees a change.</li>
  </ul>

  <h2>What has no action</h2>
  <p>
    <strong>Writes: none.</strong>
    Kiln itself does not have them yet. Restack, merge, comment and re-run are in the plans of
    Kiln, not in its code. For a comment or a review request, use the action of the GitHub
    connector.
  </p>

  <h2>Limits</h2>
  <ul>
    <li>No GitHub GraphQL schema is in the repository. The package does not check the queries again.</li>
    <li>When GitHub refuses the stack fields of the list query, the query fails. Kiln has the same limit.</li>
    <li>A link from a stack to a pull request has the relation <code>mentions</code>, not "member of".</li>
    <li>Neither type maps onto a shared type. The pull requests are the work items, in the GitHub connector.</li>
    <li><code>kiln.stacks.get</code> reads the lists again to find one stack: up to 20 pages of each list.</li>
    <li>The cursor holds the id of each record of a connection. It grows with the number of plan items.</li>
    <li>Nobody measured the GraphQL rate limit cost of a pass.</li>
  </ul>

  <h2>Not verified against the live service</h2>
  <ul>
    <li>Each query and each answer. The fixtures are the ones of the test suite of Kiln, or hand-made. Nobody recorded them.</li>
    <li>That GitHub sends the stack fields that the list query asks for.</li>
    <li>The OAuth grant, with the secrets under the connector id <code>kiln</code>.</li>
  </ul>
  <p class="next">Next: <a href="#/lumberyard">Lumberyard</a>.</p>
</template>
