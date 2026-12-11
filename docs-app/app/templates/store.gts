import { Sample } from 'docs-app/components/example'
import postgres from '../../samples/store/postgres.ts?raw'
import pglite from '../../samples/store/pglite.ts?raw'
import rotate from '../../samples/store/rotate.ts?raw'
import options from '../../samples/store/options.ts?raw'

<template>
  <h1>The store</h1>
  <p class="lead">
    <code>@biscuit-ts/store</code>
    is the Postgres store. It holds the connections, the sealed tokens, the mirror, the links,
    the sync state and the approvals.
  </p>

  <h2>Postgres setup</h2>
  <p>
    The store needs no driver of its own. Give it a
    <code>pg</code>
    Pool. Your app can share its own Pool.
  </p>
  <Sample @file="store/postgres.ts" @source={{postgres}} />
  <p>
    For tests and development, use PGlite. It needs no server. The guide tests run the single-box
    recipe on it.
  </p>
  <Sample @file="store/pglite.ts" @source={{pglite}} />
  <p>
    <code>memoryStore()</code>
    of core is a third store, for tests and for the demo of this guide. It keeps nothing.
  </p>

  <h2>Migrations</h2>
  <ul>
    <li>Call <code>await store.migrate()</code> at each start. A second call changes nothing.</li>
    <li>The migrations are in the code of the package. No external tool is necessary.</li>
    <li><code>migrate</code> runs in one transaction, under an advisory lock. Two processes can call it together.</li>
    <li>All tables are in one schema, <code>biscuit</code> by default.</li>
    <li>The role that calls <code>migrate</code> must be able to create a schema.</li>
    <li>The role of the app needs only <code>select</code>, <code>insert</code>, <code>update</code> and <code>delete</code> on the tables.</li>
  </ul>

  <h2>The encryption key</h2>
  <p>
    The store seals the credentials of each connection with AES-256-GCM. The database holds no
    plaintext token. Make a key of 32 random bytes:
  </p>
  <pre tabindex="0"><code class="language-bash">openssl rand -base64 32</code></pre>
  <ul>
    <li>Pass the key as base64 or as hex. Keep it in your secret store, not in the database.</li>
    <li>The store refuses a key that is short or that has a pattern.</li>
    <li>The sealed bytes are bound to their tenant and connection. A copy in another row does not open.</li>
  </ul>
  <h3>Rotate the key</h3>
  <Sample @file="store/rotate.ts" @source={{rotate}} />

  <h2>Tenants, and the row level security option</h2>
  <p>
    Each method needs a tenant, or reads it from the connection. Each statement on a tenant table
    has a tenant condition. An empty tenant throws.
  </p>
  <p>
    <code>rowLevelSecurity: true</code>
    adds a second barrier in the database. It is off by default.
  </p>
  <Sample @file="store/options.ts" @source={{options}} />
  <ul>
    <li>A statement then sees a row only when the setting <code>biscuit.tenant</code> is the tenant of the row.</li>
    <li>The store sets that setting for one transaction only. A shared Pool is safe.</li>
    <li>Connect the app with a role that is not a superuser. Postgres applies no policy to a superuser.</li>
    <li>Keep the option the same in each process.</li>
  </ul>
  <p>
    The policies protect against a bug that forgets a tenant filter. They do not protect against
    a person who can run SQL as the role of the app.
  </p>

  <h2>Search, and the semantic option</h2>
  <p>
    With no more setup,
    <code>search</code>
    of a query is Postgres full-text search over the title and the text of each record.
  </p>
  <p>To add vector search:</p>
  <ol>
    <li>Install the pgvector extension on the server.</li>
    <li>Give the store an <code>embed</code> function: texts in, one vector for each text out.</li>
    <li>Run <code>store.migrate()</code> again.</li>
  </ol>
  <ul>
    <li>The score is then a blend of the text rank and the vector similarity.</li>
    <li>The filters of the query, the tenant and the visibility bind the vector matches too.</li>
    <li>With no <code>embed</code>, or when <code>embed</code> throws, the search is full-text only.</li>
  </ul>
  <div class="notice">
    <p>
      The text of each record goes to your
      <code>embed</code>
      function. Do not send it to a service that must not see the mirrored data.
    </p>
  </div>

  <h2>Another store</h2>
  <p>
    <code>@biscuit-ts/store/conformance</code>
    exports the tests of the
    <code>Store</code>
    contract. Another store can run them.
  </p>
  <p class="next">Next: <a href="#/security">Security</a>.</p>
</template>
