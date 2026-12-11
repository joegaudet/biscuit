import { Sample } from 'docs-app/components/example'
import box from '../../samples/hosting/single-box/box.ts?raw'
import main from '../../samples/hosting/single-box/main.ts?raw'
import boxTest from '../../samples/tests/single-box.test.ts?raw'
import vercelFunction from '../../samples/hosting/vercel/api/biscuit.ts?raw'
import vercelJson from '../../samples/hosting/vercel/vercel.json?raw'
import flyToml from '../../samples/hosting/fly/fly.toml?raw'
import dockerfile from '../../samples/hosting/fly/Dockerfile?raw'
import deploy from '../../samples/hosting/fly/deploy.sh?raw'
import cron from '../../samples/worker/cron.ts?raw'

<template>
  <h1>Hosting recipes</h1>
  <p class="lead">
    Biscuit is two processes and one Postgres database. Any host that runs those works.
  </p>

  <h2>The host-neutral shape</h2>
  <div class="table-wrap" tabindex="0">
    <table>
      <thead>
        <tr><th scope="col">Part</th><th scope="col">Needs</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>The web process</td>
          <td>A public HTTPS URL. A Fetch handler: a Node server, or a serverless function.</td>
        </tr>
        <tr>
          <td>The worker</td>
          <td>A long-lived Node process with no port. Or a schedule that calls <code>runOnce</code>.</td>
        </tr>
        <tr>
          <td>The store</td>
          <td>One Postgres database that both processes reach.</td>
        </tr>
        <tr>
          <td>Secrets</td>
          <td>The same values in both processes: the encryption key and the secrets of each connector.</td>
        </tr>
      </tbody>
    </table>
  </div>
  <ul>
    <li>Run <code>store.migrate()</code> at the start of each process. It is safe to call it two times.</li>
    <li>You can run more than one worker. The lease keeps them apart: see <a href="#/worker">The worker</a>.</li>
    <li>The web process keeps no state in memory. You can run more than one.</li>
  </ul>

  <h2>A single box: one Node program <small>(this recipe runs in the guide tests)</small></h2>
  <p>
    The smallest setup is one Node program with both parts. It suits development and a small
    team.
  </p>
  <Sample @file="hosting/single-box/box.ts" @source={{box}} />
  <Sample @file="hosting/single-box/main.ts" @source={{main}} />
  <p>
    The guide tests start
    <code>startBox</code>
    with PGlite in memory. The test connects a fake service, runs the worker one time and reads
    the mirror over real HTTP.
  </p>
  <Sample @file="tests/single-box.test.ts" @source={{boxTest}} @note="runs in the guide tests" />
  <p>
    The test proves the wiring. It does not prove a production setup: the service is fake, and
    PGlite is not a Postgres server.
  </p>

  <h2>Vercel for the web process, Fly.io for the worker</h2>
  <div class="notice">
    <p>
      <strong>NOT RUN.</strong>
      Nobody deployed this recipe. The TypeScript file compiles. The config files follow the
      documentation of each host. Test each step before you rely on it.
    </p>
  </div>
  <h3>The web process as a Vercel Function</h3>
  <p>One function takes each route. A rewrite sends the base path to it.</p>
  <Sample @file="hosting/vercel/api/biscuit.ts" @source={{vercelFunction}} @note="NOT RUN: compiles only" />
  <Sample @file="hosting/vercel/vercel.json" @source={{vercelJson}} @language="json" @note="NOT RUN" />
  <ul>
    <li>Set each variable of the <a href="#/quick-start">quick start</a> in the Vercel project.</li>
    <li>Set <code>publicUrl</code> to the production URL of the project.</li>
    <li>
      Check one thing first: the function must see the path
      <code>/biscuit/…</code>
      in the URL of the request. The handler finds its routes there.
    </li>
    <li>A function opens a database connection for each instance. Use a pooled Postgres URL.</li>
  </ul>
  <h3>The worker on Fly.io</h3>
  <p>The worker is the program of the quick start, in a container with no public port.</p>
  <Sample @file="hosting/fly/fly.toml" @source={{flyToml}} @language="yaml" @note="NOT RUN" />
  <Sample @file="hosting/fly/Dockerfile" @source={{dockerfile}} @language="bash" @note="NOT RUN" />
  <Sample @file="hosting/fly/deploy.sh" @source={{deploy}} @language="bash" @note="NOT RUN" />
  <ul>
    <li>The Dockerfile expects your own build of <code>worker.ts</code> in <code>dist/</code>.</li>
    <li>Give the worker the same database URL and the same encryption key as the web process.</li>
    <li>Fly stops a machine with a signal. The worker of the quick start then waits for each page in flight.</li>
  </ul>

  <h2>With no long-lived process</h2>
  <p>
    A host with only functions can run the worker from a schedule. The cron variant is on the
    worker page. This file compiles. Nobody ran it on a host.
  </p>
  <Sample @file="worker/cron.ts" @source={{cron}} @note="NOT RUN on a host: compiles only" />
  <p>
    A schedule of one minute means that a change can wait one minute and more. Register the
    webhooks of each service, so live changes do not wait for a poll.
  </p>
  <p class="next">Next: <a href="#/ember">Ember</a>.</p>
</template>
