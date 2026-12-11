import { Sample } from 'docs-app/components/example'
import store from '../../samples/warp-drive/store.ts?raw'
import requests from '../../samples/warp-drive/requests.ts?raw'
import live from '../../samples/warp-drive/live.ts?raw'
import server from '../../samples/live/server.ts?raw'
import names from '../../samples/live/names.ts?raw'

<template>
  <h1>WarpDrive and live updates</h1>
  <p class="lead">
    Two optional packages.
    <code>@biscuit-ts/millwork</code>
    gives mirrored records to a WarpDrive store.
    <code>@biscuit-ts/dovetail</code>
    sends each change of the mirror to open tabs.
  </p>

  <h2>WarpDrive: <code>@biscuit-ts/millwork</code></h2>
  <p>
    Use it when your Ember app keeps mirrored data in its WarpDrive store. It has schemas for the
    five shared types, request builders and a request handler. It uses
    <a href="https://ember-workbench.dev/millwork/">Millwork</a>
    codecs for dates and enums.
  </p>
  <Sample @file="warp-drive/store.ts" @source={{store}} />
  <p>
    For a store that exists already, call
    <code>registerBiscuitSchemas(store)</code>
    one time.
  </p>
  <Sample @file="warp-drive/requests.ts" @source={{requests}} />
  <ul>
    <li>A record has one identity. A page, a find, a relationship and a live update give the same object.</li>
    <li>A record is read-only. A write throws.</li>
    <li>A ref field is there two times: <code>author</code> is the ref, <code>authorRecord</code> is the record.</li>
    <li>A relationship is <code>null</code> until the store has the record. Load it with <code>include: true</code>.</li>
  </ul>
  <h3>Limits of the WarpDrive package</h3>
  <ul>
    <li>The store must use the JSON:API cache.</li>
    <li>
      The schema of a native type is
      <strong>best effort</strong>. It comes from a JSON Schema or from one sample record. Nothing
      is checked.
    </li>
    <li>A new record does not go into a list that is open. Run the query again.</li>
    <li>These samples compile against WarpDrive. The guide runs no WarpDrive store in the page.</li>
  </ul>

  <h2>Live updates: <code>@biscuit-ts/dovetail</code></h2>
  <p>
    <a href="https://ember-workbench.dev/dovetail/">Dovetail</a>
    has rooms with a JSON:API feed.
    <code>liveMirror</code>
    turns each changed record into resources and publishes them to the room of the record.
  </p>
  <Sample @file="live/server.ts" @source={{server}} />
  <p>The server and the browser make the same names from one small module:</p>
  <Sample @file="live/names.ts" @source={{names}} />
  <p>In the browser, put a change in the WarpDrive cache with the functions of the first package:</p>
  <Sample @file="warp-drive/live.ts" @source={{live}} />

  <h3>Who can join a room</h3>
  <ul>
    <li>Nobody can write to a Biscuit room. Only the server publishes.</li>
    <li>A join is refused with no user, and for the room of another tenant.</li>
    <li>Then <code>filterQuery</code> of your policy decides, as for a query.</li>
    <li>A scope list allows the rooms of those scopes. The <code>all</code> room needs <code>'all'</code>.</li>
    <li>With no policy, a join is refused. An error of a hook is a refusal.</li>
  </ul>

  <h3>Limits of the live package</h3>
  <ul>
    <li>
      <strong>The package has the server side and the names. It has no browser side.</strong>
      The Ember addon has a live adapter interface, and no Dovetail adapter yet.
    </li>
    <li>
      With two processes, both Dovetail servers need one bus. A test proves the relay on a memory
      bus. No test runs the Postgres bus.
    </li>
    <li>Nothing is kept when Dovetail is down. Load the first state with a Biscuit query.</li>
    <li>After a restart, a delete can go to more rooms than needed, when you use your own <code>room</code> function.</li>
    <li>A record that changes its scope while the process is down stays in its old room until a client loads again.</li>
    <li>Dovetail refuses a room name, a type or an id longer than 256 characters.</li>
    <li>The default rooms follow scopes. A policy that filters in another way needs its own rooms.</li>
  </ul>
  <p class="next">Next: <a href="#/marquetry">Marquetry</a>.</p>
</template>
