import { Sample } from 'docs-app/components/example'
import ConnectorFacts from 'docs-app/components/connector-facts'
import source from '../../samples/connectors/benchdog.ts?raw'

<template>
  <h1>Benchdog</h1>
  <p class="lead">
    <code>@biscuit-ts/benchdog</code>:
    <a href="https://ember-workbench.dev/benchdog/">Benchdog</a>
    is a feature flag service that a host app mounts as a library. The connector lets an agent
    read and change flags. It mirrors the flags of each environment.
  </p>
  <div class="notice">
    <p>
      <strong>The connector was never run against a live Benchdog host.</strong>
      Each test uses a fake service.
    </p>
  </div>

  <h2>What the host app must do</h2>
  <p>
    Benchdog has no API keys and no OAuth. Your app mounts its admin API, and your
    <code>authenticate</code>
    function decides who each request is. So there is nothing to register at a vendor.
  </p>
  <ul>
    <li>
      <strong>Accept the token.</strong>
      The connector sends the pasted token as a bearer token. Your Benchdog mount must accept it
      and return a user. Biscuit cannot make this token. Benchdog cannot make it.
    </li>
    <li>
      <strong>Give the user roles.</strong>
      <code>viewer</code>
      reads.
      <code>editor</code>
      writes.
      <code>approver</code>
      decides approvals. The connector skips an environment where the user has no role.
    </li>
    <li><strong>Say where the API is.</strong> Set the setting <code>baseUrl</code> to the mount URL of the admin API.</li>
    <li>
      <strong>Send the audit webhook (optional).</strong>
      Wrap the flag store of Benchdog with its webhook sink. The URL must carry
      <code>?account=</code>
      and the account. Give Biscuit the same secret as
      <code>webhookSecret</code>.
    </li>
  </ul>
  <Sample @file="connectors/benchdog.ts" @source={{source}} />

  <ConnectorFacts @id="benchdog" />
  <p>
    59 actions come from the OpenAPI document of Benchdog. 13 are hand-written for routes that
    the document does not list. No schema checks those 13. A person reviewed 46 actions.
  </p>
  <ul>
    <li>A change that the end users of an environment see is <code>public</code>: put, kill or promote a flag.</li>
    <li>Each write of a flag or a segment needs a <code>reason</code>. Benchdog puts it in its audit log.</li>
    <li>
      <strong>There are two kinds of approval.</strong>
      Your policy can hold a write for a Biscuit approval. A protected Benchdog environment then
      also holds the change for a Benchdog approval. The output then has
      <code>applied: false</code>.
    </li>
    <li>No type maps onto a shared type. A flag is a switch, not a work item.</li>
  </ul>

  <h2>Sync and webhooks</h2>
  <ul>
    <li>The audit log is the change feed. A poll reads the entries after the last one.</li>
    <li><code>flags</code> and <code>audit</code> poll each 60 seconds. A poll with no news costs one small request for each environment.</li>
    <li>The audit backfill reads the last 90 days.</li>
    <li>
      The webhook signature is
      <code>x-benchdog-signature</code>: the HMAC-SHA256 of the body.
    </li>
    <li>
      The scheme has no timestamp. A replay of an old delivery has a valid signature. Only the
      delivery id drops a resend.
    </li>
    <li>A delivery with no <code>account</code> in the URL is ignored.</li>
  </ul>

  <h2>What the connector cannot do today</h2>
  <ul>
    <li>It cannot get a token. The host app must issue one and accept it.</li>
    <li>It cannot read one approval by id, or a decided approval. Benchdog has no route for that.</li>
    <li>It cannot read a segment alone. It reads the flag set.</li>
    <li>It cannot give a flag URL an environment. So the default connector has no reference.</li>
    <li>It cannot run the cron routes or read the event stream. The package lists 11 routes with no action.</li>
    <li>A poll reads at most 20 pages of new entries. A flag that was deleted in the rest stays in the mirror.</li>
    <li>A flag has no time of change. A flag from the backfill has no <code>updatedAt</code>.</li>
  </ul>

  <h2>Not verified against the live service</h2>
  <ul>
    <li>Each request and each response. The schema is a copy of the Benchdog spec at commit 725d9ea.</li>
    <li>The 13 hand-written actions. A person read them from the route table of Benchdog.</li>
    <li>The webhook signature of the audit sink.</li>
  </ul>
  <p class="next">Next: <a href="#/kiln">Kiln</a>.</p>
</template>
