import { Sample } from 'docs-app/components/example'
import authenticate from '../../samples/clients/authenticate.ts?raw'
import rails from '../../samples/clients/rails.rb?raw'
import django from '../../samples/clients/django.py?raw'

<template>
  <h1>Rails and Django</h1>
  <p class="lead">
    Biscuit runs in Node. A Rails app or a Django app calls its HTTP API with a thin client.
  </p>
  <div class="notice">
    <p>
      <strong>Neither client is published, and neither name is final.</strong>
      The gem name
      <code>biscuit-ts-rails</code>
      is taken on RubyGems: another author has a cookie consent banner with that name (checked
      2026-12-11). The gem needs another name before a release. PyPI had no
      <code>biscuit-django</code>
      on the same day, but that name can change with the gem.
    </p>
  </div>

  <h2>What the clients do</h2>
  <ul>
    <li>One method for each route of the API: run an action, query the mirror, read approvals and connections.</li>
    <li>A short-lived signed token that tells the Node process who the caller is.</li>
    <li>A read is sent again after a timeout or a 502. A write is never sent again.</li>
  </ul>
  <p>The clients do not run a connector. They keep no token of a service.</p>
  <div class="table-wrap" tabindex="0">
    <table>
      <thead>
        <tr><th scope="col"></th><th scope="col">Rails</th><th scope="col">Django</th></tr>
      </thead>
      <tbody>
        <tr><th scope="row">Folder of the repository</th><td><code>ruby/biscuit-ts-rails</code></td><td><code>python/biscuit-django</code></td></tr>
        <tr><th scope="row">Needs</th><td>Ruby 3.3, Rails 7.1</td><td>Python 3.11, Django 4.2</td></tr>
        <tr><th scope="row">HTTP</th><td><code>net/http</code>, no other dependency</td><td><code>urllib</code>, no other dependency</td></tr>
      </tbody>
    </table>
  </div>

  <h2>Rails</h2>
  <Sample @file="clients/rails.rb" @source={{rails}} @language="ruby" @note="from the gem README; the guide does not run Ruby" />
  <p>
    <code>biscuit</code>
    is a client for
    <code>current_user</code>.
    <code>biscuit_for(user)</code>
    is a client for another user. With no tenant, the client raises. It never guesses a tenant.
  </p>

  <h2>Django</h2>
  <Sample @file="clients/django.py" @source={{django}} @language="python" @note="from the package README; the guide does not run Python" />
  <p>
    <code>get_client(request)</code>
    gives a client for the caller of the request. The tenant comes from your
    <code>tenant_of</code>
    function.
  </p>

  <h2>The caller token</h2>
  <p>
    Both clients sign a JWT with HMAC-SHA256 for each request. Rails or Django shares one secret
    with the Node process.
  </p>
  <div class="table-wrap" tabindex="0">
    <table>
      <thead>
        <tr><th scope="col">Claim</th><th scope="col">Value</th></tr>
      </thead>
      <tbody>
        <tr><td><code>tenant</code></td><td>The tenant. Required.</td></tr>
        <tr><td><code>sub</code></td><td>The user id. Absent for a tenant with no user.</td></tr>
        <tr><td><code>aud</code></td><td><code>"biscuit"</code></td></tr>
        <tr><td><code>iat</code>, <code>exp</code></td><td>The time of the request, and 60 seconds more.</td></tr>
      </tbody>
    </table>
  </div>
  <p>
    Verify the token in the
    <code>authenticate</code>
    hook of the web process. The server does not depend on
    <code>jose</code>: add it to your Node app.
  </p>
  <Sample @file="clients/authenticate.ts" @source={{authenticate}} />
  <ul>
    <li>Use a secret of 32 random bytes or more. Use it for this token only.</li>
    <li>A person who has the secret can act as each tenant. Rotate it when a person leaves.</li>
    <li>Call the server over HTTPS. A copy of a token works until it expires.</li>
  </ul>

  <h2>What stays on the Node process</h2>
  <ul>
    <li>
      <strong>Webhooks.</strong>
      A signature covers the exact bytes of the body. Send each webhook of a service to the Node
      web process, not through Rails or Django.
    </li>
    <li>
      <strong>The OAuth flow.</strong>
      The browser of the user calls the start route of the Node process, because that route sets
      the state cookie.
    </li>
    <li><strong>The policy.</strong> <code>approveWrite</code> and <code>filterQuery</code> are functions of the Node app.</li>
  </ul>
  <p class="next">Next: the connectors, from <a href="#/github">GitHub</a>.</p>
</template>
