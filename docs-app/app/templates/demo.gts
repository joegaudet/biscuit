import AgentDemo from 'docs-app/components/demos/agent-demo'

<template>
  <h1>Demo: an agent across GitHub and Slack</h1>
  <div class="notice" data-demo-notice>
    <p>
      <strong>This page is a simulation.</strong>
      The services are fake. The agent is a script, not a model. The Biscuit runtime, the tools
      and the components are real.
    </p>
  </div>
  <p>
    The mirror holds one pull request of a fake GitHub and one message of a fake Slack. Run the
    three steps. Then approve the write, or reject it.
  </p>
  <AgentDemo />

  <h2>What is real, and what is not</h2>
  <div class="table-wrap" tabindex="0">
    <table data-demo-real>
      <thead>
        <tr><th scope="col">Part</th><th scope="col">In this page</th></tr>
      </thead>
      <tbody>
        <tr><td>The runtime (<code>createBiscuit</code>), the policy check and the approvals</td><td>Real. It runs in your browser.</td></tr>
        <tr><td>The GitHub and Slack connectors: token auth, record mapping, references, the post action</td><td>Real code, with no REST action group of GitHub.</td></tr>
        <tr><td>The link pass</td><td>Real. It found the URL in the message text.</td></tr>
        <tr><td>The tools (<code>createTools</code>)</td><td>Real. Each call and each result above is theirs.</td></tr>
        <tr><td>The web handler and the typed client</td><td>Real. The handler runs in the page, not on a server.</td></tr>
        <tr><td>The cards: Marquetry <code>&lt;Render&gt;</code>, the Biscuit catalog, the approval card</td><td>Real components.</td></tr>
        <tr><td>GitHub and Slack</td><td><strong>Fake.</strong> A fake service answers with four hand-made payloads.</td></tr>
        <tr><td>The agent</td><td><strong>A script.</strong> Three fixed tool calls and three fixed UI elements. No model runs.</td></tr>
        <tr><td>The store</td><td>The memory store. Reset makes a new one.</td></tr>
        <tr><td>OAuth</td><td><strong>Not here.</strong> The two connections come from the token flow.</td></tr>
        <tr><td>The Slack event after the post</td><td><strong>Simulated.</strong> The fake backend writes the new message to the mirror, as the webhook does in production.</td></tr>
        <tr><td>Node <code>crypto</code></td><td>A small shim gives random ids. Signatures and sealed tokens do not run in the page.</td></tr>
      </tbody>
    </table>
  </div>
</template>
