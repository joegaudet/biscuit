// The facts of one connector, computed from the built package by scripts/connector-data.mjs.
import Component from '@glimmer/component'
import data from '../../.generated/connectors.json'

interface Facts {
  id: string
  name: string
  baseUrl: string
  auth: { type: string; kind: string; label: string | null; secrets: string[]; scopes: string[] }[]
  actions: number
  risks: { read: number; write: number; public: number; destructive: number }
  types: { name: string; title: string; shared: string | null }[]
  sync: { name: string; types: string[]; pollSeconds: number | null }[]
  webhooks: boolean
  references: number
}

const all = data as unknown as Record<string, Facts>

const AUTH_TYPES: Record<string, string> = {
  oauth2: 'OAuth 2',
  token: 'A pasted token',
  custom: 'A flow of the connector',
}
const KINDS: Record<string, string> = { user: 'A person', install: 'A bot or an install' }

function pollText(seconds: number | null): string {
  if (seconds === null) return 'The default of the worker (300 s)'
  if (seconds % 3600 === 0) return `${seconds / 3600} h`
  if (seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

const authType = (type: string): string => AUTH_TYPES[type] ?? type
const kindText = (kind: string): string => KINDS[kind] ?? kind
const list = (items: readonly string[]): string => (items.length ? items.join(', ') : 'none')

export default class ConnectorFacts extends Component<{
  Args: { id: string; second?: string }
}> {
  get facts(): Facts {
    const facts = all[this.args.id]
    if (!facts) throw new Error(`No connector data for ${this.args.id}`)
    return facts
  }

  get second(): Facts | undefined {
    return this.args.second ? all[this.args.second] : undefined
  }

  <template>
    <section class="facts" data-connector-facts={{@id}}>
      <h2>The connector in numbers</h2>
      <p>
        A script reads the built package and writes these tables
        (<code>docs-app/scripts/connector-data.mjs</code>). So they show what the code has.
      </p>
      <div class="table-wrap" tabindex="0">
        <table class="risk-table">
          <caption>Actions by risk</caption>
          <thead>
            <tr>
              <th scope="col">Connector</th>
              <th scope="col">read</th>
              <th scope="col">write</th>
              <th scope="col">public</th>
              <th scope="col">destructive</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            <tr data-facts-risks>
              <th scope="row"><code>{{@id}}</code></th>
              <td>{{this.facts.risks.read}}</td>
              <td>{{this.facts.risks.write}}</td>
              <td>{{this.facts.risks.public}}</td>
              <td>{{this.facts.risks.destructive}}</td>
              <td data-facts-total>{{this.facts.actions}}</td>
            </tr>
            {{#if this.second}}
              <tr>
                <th scope="row"><code>{{@second}}</code></th>
                <td>{{this.second.risks.read}}</td>
                <td>{{this.second.risks.write}}</td>
                <td>{{this.second.risks.public}}</td>
                <td>{{this.second.risks.destructive}}</td>
                <td>{{this.second.actions}}</td>
              </tr>
            {{/if}}
          </tbody>
        </table>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <caption>Ways to connect</caption>
          <thead>
            <tr>
              <th scope="col">How</th>
              <th scope="col">Who the connection acts as</th>
              <th scope="col">Label</th>
              <th scope="col">Secrets that the host app gives</th>
            </tr>
          </thead>
          <tbody>
            {{#each this.facts.auth as |auth|}}
              <tr>
                <td>{{authType auth.type}}</td>
                <td>{{kindText auth.kind}} (<code>{{auth.kind}}</code>)</td>
                <td>{{if auth.label auth.label "—"}}</td>
                <td>{{list auth.secrets}}</td>
              </tr>
            {{/each}}
          </tbody>
        </table>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <caption>Mirrored types</caption>
          <thead>
            <tr>
              <th scope="col">Native type</th>
              <th scope="col">Shared type</th>
            </tr>
          </thead>
          <tbody>
            {{#each this.facts.types as |type|}}
              <tr>
                <td><code>{{type.name}}</code></td>
                <td>{{if type.shared type.shared "none"}}</td>
              </tr>
            {{/each}}
          </tbody>
        </table>
      </div>
      <div class="table-wrap" tabindex="0">
        <table>
          <caption>Sync resources</caption>
          <thead>
            <tr>
              <th scope="col">Resource</th>
              <th scope="col">Types</th>
              <th scope="col">Poll</th>
            </tr>
          </thead>
          <tbody>
            {{#each this.facts.sync as |resource|}}
              <tr>
                <td><code>{{resource.name}}</code></td>
                <td>{{list resource.types}}</td>
                <td>{{pollText resource.pollSeconds}}</td>
              </tr>
            {{/each}}
          </tbody>
        </table>
      </div>
      <p data-facts-webhooks>
        {{#if this.facts.webhooks}}
          The connector takes webhooks.
        {{else}}
          The connector takes no webhooks. The mirror changes only when a poll runs.
        {{/if}}
        It has
        {{this.facts.references}}
        reference
        {{if (one this.facts.references) "pattern" "patterns"}}
        for the link pass.
      </p>
    </section>
  </template>
}

function one(count: number): boolean {
  return count === 1
}
