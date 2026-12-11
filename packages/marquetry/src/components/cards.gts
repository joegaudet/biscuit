// The components of the catalog. Each one takes the props that the catalog validated and
// shows them with a component of `@biscuit-ts/ember`. This file has no markup of a record:
// the views of the shared types, the approval card and the sync status panel are reused.
//
// Text of a prop is bound as text. No template here has triple curlies or `htmlSafe`. A link
// goes through `safeUrl` in the reused views, so only `http:` and `https:` open.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import { array } from '@ember/helper'
import { on } from '@ember/modifier'
import type {
  CalendarEvent,
  Connection,
  Message,
  Person,
  RecordRef,
  Repo,
  SharedRecord,
  Thread,
  WorkItem,
} from '@biscuit-ts/core'
import {
  BiscuitEvent,
  BiscuitMessage,
  BiscuitPerson,
  BiscuitRepo,
  BiscuitSyncStatus,
  BiscuitThread,
  BiscuitWorkItem,
  connections,
  links,
} from '@biscuit-ts/ember'
import type { ConnectionsResource, LinksResource } from '@biscuit-ts/ember'
import type { MarquetryComponentSignature } from '@ember-marquetry/ember'
import type { BiscuitComponentName, BiscuitInlineRecord, BiscuitProps } from '../catalog.ts'
import { groupLinks, isRef, type LinkGroup } from '../links.ts'
import { ApprovalById, RecordByRef } from './by-ref.gts'

type Signature<Name extends BiscuitComponentName> = MarquetryComponentSignature<BiscuitProps<Name>>

/** The fields of a shared type, without the two props of the card and without `undefined`. */
function sharedOf<T extends SharedRecord>(
  type: T['type'],
  props: { connector?: string | undefined; url?: string | undefined; type?: unknown },
): T {
  const { connector: _connector, url: _url, ...fields } = props
  const shared: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields)) {
    // An image address of generated UI is never loaded: it could carry data to another host.
    if (value !== undefined && key !== 'avatarUrl') shared[key] = value
  }
  return { ...shared, type } as unknown as T
}

const person = (props: BiscuitProps<'BiscuitPersonCard'>) => sharedOf<Person>('person', props)
const message = (props: BiscuitProps<'BiscuitMessageCard'>) => sharedOf<Message>('message', props)
const thread = (props: BiscuitProps<'BiscuitThreadCard'>) => sharedOf<Thread>('thread', props)
const workItem = (props: BiscuitProps<'BiscuitWorkItemCard'>) =>
  sharedOf<WorkItem>('work-item', props)
const repo = (props: BiscuitProps<'BiscuitRepoCard'>) => sharedOf<Repo>('repo', props)
const event = (props: BiscuitProps<'BiscuitEventCard'>) =>
  sharedOf<CalendarEvent>('event', props)

/** The line that says which service a card of inline data comes from. */
const Source: TOC<{ Args: { connector: string | undefined } }> = <template>
  {{#if @connector}}
    <p class="biscuit-record__meta" data-biscuit-source>From {{@connector}}</p>
  {{/if}}
</template>

export const BiscuitPersonCard: TOC<Signature<'BiscuitPersonCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitPersonCard" ...attributes>
    <BiscuitPerson @person={{person @props}} @url={{@props.url}} />
    <Source @connector={{@props.connector}} />
  </div>
</template>

export const BiscuitMessageCard: TOC<Signature<'BiscuitMessageCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitMessageCard" ...attributes>
    <BiscuitMessage @message={{message @props}} @url={{@props.url}} />
    <Source @connector={{@props.connector}} />
  </div>
</template>

export const BiscuitThreadCard: TOC<Signature<'BiscuitThreadCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitThreadCard" ...attributes>
    <BiscuitThread @thread={{thread @props}} @url={{@props.url}} />
    <Source @connector={{@props.connector}} />
  </div>
</template>

export const BiscuitWorkItemCard: TOC<Signature<'BiscuitWorkItemCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitWorkItemCard" ...attributes>
    <BiscuitWorkItem @item={{workItem @props}} @url={{@props.url}} />
    <Source @connector={{@props.connector}} />
  </div>
</template>

export const BiscuitRepoCard: TOC<Signature<'BiscuitRepoCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitRepoCard" ...attributes>
    <BiscuitRepo @repo={{repo @props}} @url={{@props.url}} />
    <Source @connector={{@props.connector}} />
  </div>
</template>

export const BiscuitEventCard: TOC<Signature<'BiscuitEventCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitEventCard" ...attributes>
    <BiscuitEvent @event={{event @props}} @url={{@props.url}} />
    <Source @connector={{@props.connector}} />
  </div>
</template>

/** One record, loaded from the mirror by its reference. */
export const BiscuitRecordCard: TOC<Signature<'BiscuitRecordCard'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitRecordCard" ...attributes>
    <RecordByRef @ref={{@props}} />
  </div>
</template>

/** An inline record of a list, with the view of its shared type. */
class InlineRecord extends Component<{ Args: { record: BiscuitInlineRecord } }> {
  private shared<T extends SharedRecord>(type: T['type']): T | undefined {
    const { shared } = this.args.record
    return shared.type === type ? sharedOf<T>(type, shared) : undefined
  }

  get person(): Person | undefined {
    return this.shared<Person>('person')
  }
  get message(): Message | undefined {
    return this.shared<Message>('message')
  }
  get thread(): Thread | undefined {
    return this.shared<Thread>('thread')
  }
  get workItem(): WorkItem | undefined {
    return this.shared<WorkItem>('work-item')
  }
  get repo(): Repo | undefined {
    return this.shared<Repo>('repo')
  }
  get event(): CalendarEvent | undefined {
    return this.shared<CalendarEvent>('event')
  }

  <template>
    {{#if this.person}}
      <BiscuitPerson @person={{this.person}} @url={{@record.url}} />
    {{else if this.message}}
      <BiscuitMessage @message={{this.message}} @url={{@record.url}} />
    {{else if this.thread}}
      <BiscuitThread @thread={{this.thread}} @url={{@record.url}} />
    {{else if this.workItem}}
      <BiscuitWorkItem @item={{this.workItem}} @url={{@record.url}} />
    {{else if this.repo}}
      <BiscuitRepo @repo={{this.repo}} @url={{@record.url}} />
    {{else if this.event}}
      <BiscuitEvent @event={{this.event}} @url={{@record.url}} />
    {{/if}}
    <Source @connector={{@record.connector}} />
  </template>
}

type ListItem = BiscuitProps<'BiscuitRecordList'>['records'][number]

const refOf = (item: ListItem): RecordRef | undefined => (isRef(item) ? item : undefined)
const inlineOf = (item: ListItem): BiscuitInlineRecord | undefined =>
  isRef(item) ? undefined : (item as BiscuitInlineRecord)

/** A list of records: references that load from the mirror, or inline shared records. */
export const BiscuitRecordList: TOC<Signature<'BiscuitRecordList'>> = <template>
  <section class="biscuit biscuit-card biscuit-record-list" data-biscuit-card="BiscuitRecordList" ...attributes>
    {{#if @props.title}}
      <h3 class="biscuit-record-list__title" data-biscuit-list-title>{{@props.title}}</h3>
    {{/if}}
    {{#if @props.records.length}}
      <ul class="biscuit-record-list__items">
        {{#each @props.records as |item|}}
          <li class="biscuit-record-list__item" data-biscuit-list-item>
            {{#let (refOf item) (inlineOf item) as |ref inline|}}
              {{#if ref}}
                <RecordByRef @ref={{ref}} />
              {{else if inline}}
                <InlineRecord @record={{inline}} />
              {{/if}}
            {{/let}}
          </li>
        {{/each}}
      </ul>
    {{else}}
      <p class="biscuit-state biscuit-state--empty" data-biscuit-empty>No records.</p>
    {{/if}}
  </section>
</template>

/** The groups of a list of links, by connector. Each linked record loads from the mirror. */
export const LinkGroups: TOC<{ Args: { groups: readonly LinkGroup[] } }> = <template>
  {{#each @groups key="connector" as |group|}}
    <section class="biscuit-linked__group" aria-label="Linked records of {{group.connector}}" data-biscuit-link-group={{group.connector}}>
      <h4 class="biscuit-linked__connector" data-biscuit-group-name>{{group.connector}}</h4>
      <ul class="biscuit-record-list__items">
        {{#each group.items key="key" as |item|}}
          <li class="biscuit-record-list__item" data-biscuit-linked>
            <span class="biscuit-kind" data-biscuit-relation>{{item.relation}}</span>
            <RecordByRef @ref={{item.ref}} />
          </li>
        {{/each}}
      </ul>
    </section>
  {{/each}}
</template>

/** The records that the mirror links to one record, in groups by connector. */
export class BiscuitLinkedRecords extends Component<Signature<'BiscuitLinkedRecords'>> {
  get ref(): RecordRef {
    const { connector, type, id } = this.args.props
    return { connector, type, id }
  }

  readonly list: LinksResource = links(this, () => this.ref)

  get groups(): readonly LinkGroup[] {
    return groupLinks(this.list.links, this.ref)
  }

  get isFirstLoad(): boolean {
    return this.list.isLoading && this.list.links.length === 0
  }

  reload = (): void => {
    void this.list.reload()
  }

  <template>
    <section class="biscuit biscuit-card biscuit-linked" data-biscuit-card="BiscuitLinkedRecords" ...attributes>
      <h3 class="biscuit-record-list__title" data-biscuit-list-title>
        {{#if @props.title}}{{@props.title}}{{else}}Linked records{{/if}}
      </h3>
      {{#if this.list.error}}
        <div class="biscuit-state biscuit-state--error" role="alert" data-biscuit-load-error>
          <p>Could not load the links. {{this.list.error.message}}</p>
          <button type="button" class="biscuit-button" {{on "click" this.reload}}>Try again</button>
        </div>
      {{else if this.isFirstLoad}}
        <p class="biscuit-state biscuit-state--loading" data-biscuit-loading>Loading the links…</p>
      {{else if this.groups.length}}
        <LinkGroups @groups={{this.groups}} />
      {{else}}
        <p class="biscuit-state biscuit-state--empty" data-biscuit-empty>This record has no links.</p>
      {{/if}}
    </section>
  </template>
}

/** The sync status panel of one connection id. */
export class BiscuitConnectionStatus extends Component<Signature<'BiscuitConnectionStatus'>> {
  readonly list: ConnectionsResource = connections(this)

  get connection(): Connection | undefined {
    return this.list.connections.find(item => item.id === this.args.props.connectionId)
  }

  get isFirstLoad(): boolean {
    return this.list.isLoading && this.list.connections.length === 0
  }

  reload = (): void => {
    void this.list.reload()
  }

  <template>
    <div class="biscuit biscuit-card" data-biscuit-card="BiscuitConnectionStatus" ...attributes>
      {{#if this.connection}}
        <BiscuitSyncStatus @connection={{this.connection}} />
      {{else if this.list.error}}
        <div class="biscuit-state biscuit-state--error" role="alert" data-biscuit-load-error>
          <p>Could not load the connection. {{this.list.error.message}}</p>
          <button type="button" class="biscuit-button" {{on "click" this.reload}}>Try again</button>
        </div>
      {{else if this.isFirstLoad}}
        <p class="biscuit-state biscuit-state--loading" data-biscuit-loading>Loading the connection…</p>
      {{else}}
        <p class="biscuit-state biscuit-state--empty" data-biscuit-missing>
          No such connection, or you cannot see it.
        </p>
      {{/if}}
    </div>
  </template>
}

/**
 * The approval card of one approval id.
 *
 * The one prop is the id. The card reads the approval from the server, so no prop of generated
 * UI changes what the card says. The catalog entry has no event and the catalog has no action:
 * `@emit` is never called here, and only a click of a person on the card decides.
 */
export const BiscuitApproval: TOC<Signature<'BiscuitApproval'>> = <template>
  <div class="biscuit biscuit-card" data-biscuit-card="BiscuitApproval" ...attributes>
    {{! A new id makes a new loader: the card of one approval never turns into another one. }}
    {{#each (array @props.approvalId) key="@identity" as |approvalId|}}
      <ApprovalById @id={{approvalId}} />
    {{/each}}
  </div>
</template>
