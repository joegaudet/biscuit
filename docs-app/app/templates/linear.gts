import { Sample } from 'docs-app/components/example'
import ConnectorFacts from 'docs-app/components/connector-facts'
import source from '../../samples/connectors/linear.ts?raw'

<template>
  <h1>Linear</h1>
  <p class="lead">
    <code>@biscuit-ts/linear</code>: one action for each query and mutation of the Linear GraphQL
    schema, and a mirror of issues, comments, projects, teams, users, cycles, labels and workflow
    states.
  </p>
  <div class="notice">
    <p>
      <strong>No one tested this connector against the live service.</strong>
      The schema and the webhook signature come from vendor files. The other facts come from the
      documentation.
    </p>
  </div>

  <h2>What the host app must register</h2>
  <p>
    Make an OAuth application in Linear (Settings, API, OAuth applications). Give Biscuit three
    secrets:
    <code>clientId</code>,
    <code>clientSecret</code>
    and
    <code>signingSecret</code>.
  </p>
  <ul>
    <li><strong>Redirect URL.</strong> The <code>callbackUrl</code> of <code>GET /biscuit/connectors</code>.</li>
    <li><strong>Scopes.</strong> The connector asks for <code>read</code> and <code>write</code>.</li>
    <li><strong>Webhook URL.</strong> The <code>webhookUrl</code> of the same route.</li>
    <li><strong>Webhook events.</strong> Issues, Comments, Projects, Cycles, Issue labels and Users.</li>
    <li>With a pasted API key and no OAuth application, make the webhook in Settings, API, Webhooks.</li>
  </ul>
  <p>One signing secret serves each workspace. The connector cannot read a secret for each workspace.</p>

  <ConnectorFacts @id="linear" />
  <p>
    A person reviewed 41 actions. Seven mutations have no action: four sign a person in, and
    three return a new secret. To change the status of an issue, call
    <code>linear.issue.update</code>
    with
    <code>input.stateId</code>.
  </p>
  <p>
    The id of an issue record is its key, such as
    <code>ENG-42</code>, not its UUID. A URL holds the key, so a link can point at the record.
  </p>
  <Sample @file="connectors/linear.ts" @source={{source}} />

  <h2>Sync and webhooks</h2>
  <ul>
    <li><code>issues</code> and <code>comments</code> read the last 90 days of changes in the first pass. The other lists have no limit.</li>
    <li>A poll reads the records that changed after the newest time of the last pass.</li>
    <li>A poll does not see a hard delete. The <code>remove</code> webhook does.</li>
    <li>
      The signature is the header
      <code>linear-signature</code>: the HMAC-SHA256 of the raw body. The time in the body must
      be within 60 seconds of now.
    </li>
    <li>A create or an update webhook is an upsert from the body, with no request to Linear.</li>
    <li>Linear answers a spent rate limit with HTTP 400. The connector names that answer a rate limit.</li>
  </ul>

  <h2>Limits</h2>
  <ul>
    <li>
      Each connection of a workspace gets each event. So the connection of a person can hold
      records of a private team. The scope is the team id: your policy decides who sees them.
    </li>
    <li>A project of two or more teams has a scope that no single team opens.</li>
    <li>A comment that is not on an issue has no scope.</li>
    <li>An issue gets a new key when it moves to another team. The connector deletes the record of each earlier key.</li>
    <li>A bare key such as <code>ENG-42</code> is a link only when you name the team keys.</li>
  </ul>

  <h2>Not verified against the live service</h2>
  <p>The package keeps each of these facts in one object, <code>UNVERIFIED</code>.</p>
  <ul>
    <li>The OAuth URLs, the scope names, and the comma between scopes.</li>
    <li>The <code>lin_api_</code> and <code>lin_oauth_</code> token prefixes, and the rule that an API key has no <code>Bearer</code>.</li>
    <li>The names and the units of the rate-limit headers.</li>
    <li>The status 400 and the error code <code>RATELIMITED</code> of a spent rate limit.</li>
    <li>The <code>linear-delivery</code> header, and the action names <code>create</code>, <code>update</code> and <code>remove</code>.</li>
    <li>The workflow state types <code>triage</code> and <code>duplicate</code>.</li>
    <li>The text of the "not found" GraphQL error.</li>
    <li>The shape of an issue URL.</li>
  </ul>
  <p class="next">Next: <a href="#/notion">Notion</a>.</p>
</template>
