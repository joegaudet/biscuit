import { Sample } from 'docs-app/components/example'
import ConnectorFacts from 'docs-app/components/connector-facts'
import source from '../../samples/connectors/notion.ts?raw'

<template>
  <h1>Notion</h1>
  <p class="lead">
    <code>@biscuit-ts/notion</code>: one action for each operation of the official Notion SDK,
    and a mirror of pages, databases, data sources, comments and users.
  </p>
  <div class="notice">
    <p>
      <strong>No part of this package ran against the live Notion API.</strong>
      No credentials and no Notion app were available.
    </p>
  </div>

  <h2>What the host app must register</h2>
  <ul>
    <li>A <strong>public integration</strong>, for OAuth. Secrets: <code>clientId</code> and <code>clientSecret</code>.</li>
    <li>The <strong>redirect URI</strong>: the <code>callbackUrl</code> of <code>GET /biscuit/connectors</code>.</li>
    <li>
      The <strong>capabilities</strong>: read, update and insert content, read and insert
      comments, and read user information with email addresses.
    </li>
    <li>
      A <strong>webhook subscription</strong> to the
      <code>webhookUrl</code>, with the page, database, data source and comment events. Secret:
      <code>webhookVerificationToken</code>.
    </li>
  </ul>
  <p>
    For an internal integration, paste its token. A person must then share each page or database
    with the integration in Notion.
  </p>

  <ConnectorFacts @id="notion" />
  <p>
    Notion publishes no complete OpenAPI file. The source is the TypeScript of the official SDK,
    <code>@notionhq/client</code>
    5.35.0. A script reads the 83 endpoint definitions and writes a schema. Three OAuth routes
    have no action.
  </p>
  <ul>
    <li>
      <strong>Notion has no real "act as this user" grant.</strong>
      It gives one bot token for each authorization. The
      <code>user</code>
      kind lets one person connect their own set of pages.
    </li>
    <li>A comment is <code>public</code>. A page, a block and a database are <code>write</code>.</li>
    <li>
      Trash, archive and erase have their own
      <code>destructive</code>
      actions. So a policy can allow an update and still ask a person before a page goes to the
      trash.
    </li>
    <li>43 actions of four groups may not be open to you. Their descriptions say so.</li>
  </ul>

  <h2>The first webhook request</h2>
  <p>
    Notion sends a verification token one time. The connector cannot store it. Read it in your
    webhook route and store it as the secret.
  </p>
  <Sample @file="connectors/notion.ts" @source={{source}} />

  <h2>Sync and webhooks</h2>
  <ul>
    <li>Search has no "since" filter. A poll reads the newest edits first, and stops at the first old one.</li>
    <li>For each changed page, the sync reads its blocks for the text, and its comments.</li>
    <li>The first pass reads what changed in the last 90 days.</li>
    <li>
      The signature is
      <code>X-Notion-Signature</code>: the HMAC-SHA256 of the raw body. The scheme has no signed
      time, so no request is too old.
    </li>
    <li>An event carries ids, not content. So each event makes the connector read the record again.</li>
  </ul>

  <h2>Limits</h2>
  <ul>
    <li>
      <strong>The scope cannot give a per-user view.</strong>
      The API has no list of the people who can see a page. A host app that needs one must map
      scopes to people itself.
    </li>
    <li>A page in the trash is not in the search results. The mirror learns of it from a webhook only.</li>
    <li>A new comment does not change the edit time of its page. Between two edits, only a webhook shows it.</li>
    <li>A page is a work item only when it has a status in one of the three status groups of Notion.</li>
    <li>A child page and a child database are not opened for the text of their parent.</li>
    <li>Eight request types are a union. The flat input schema accepts a mix of keys of two variants.</li>
  </ul>

  <h2>Not verified against the live service</h2>
  <ul>
    <li>Each request and response shape. The fixtures are hand-made from the SDK types.</li>
    <li>The authorize URL and <code>owner=user</code>.</li>
    <li>The token exchange and the refresh, with a JSON body and a Basic header.</li>
    <li>The first webhook request and its <code>verification_token</code> body.</li>
    <li>The <code>?p=</code> URL form, and that no other host needs a pattern.</li>
    <li>The rate of about 3 requests each second.</li>
    <li>Which actions need a beta flag, a plan or a personal access token.</li>
    <li>That the comment list of a page id returns each open comment of the page.</li>
    <li>That a 403 is the answer with no comment capability.</li>
    <li>The names of the status groups in a response.</li>
  </ul>
  <p class="next">Next: <a href="#/benchdog">Benchdog</a>.</p>
</template>
