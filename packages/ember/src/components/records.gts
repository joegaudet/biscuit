// Small, plain views of the shared types, for a host app that does not use Marquetry.
// <BiscuitRecord @record={{record}} /> picks the view of the shared type of the record.
//
// Each text comes from a service. The templates bind it as text, never as HTML. A link opens
// only an `http:` or `https:` address, with `rel="noopener noreferrer"`.
import Component from '@glimmer/component'
import type { TOC } from '@ember/component/template-only'
import type {
  Message,
  MirrorRecord,
  Person,
  RecordRef,
  Repo,
  Thread,
  WorkItem,
} from '@biscuit-ts/core'
import { safeUrl } from '../format.ts'
import { formatTime } from './focus.ts'

const WORK_STATES: Readonly<Record<WorkItem['state'], string>> = {
  open: 'Open',
  'in-progress': 'In progress',
  done: 'Done',
  cancelled: 'Cancelled',
}

function workState(item: WorkItem): string {
  const shared = WORK_STATES[item.state] ?? item.state
  return item.stateLabel !== undefined && item.stateLabel !== '' && item.stateLabel.toLowerCase() !== shared.toLowerCase()
    ? `${shared} (${item.stateLabel})`
    : shared
}

function refText(ref: RecordRef | undefined): string {
  return ref ? ref.id : ''
}

/** A link to a page of a service. With no safe address, it is plain text. */
export const BiscuitExternalLink: TOC<{
  Element: HTMLAnchorElement | HTMLSpanElement
  Args: { url: string | undefined }
  Blocks: { default: [] }
}> = <template>
  {{#let (safeUrl @url) as |href|}}
    {{#if href}}
      <a class="biscuit-link" href={{href}} target="_blank" rel="noopener noreferrer" ...attributes>{{yield}}<span
          class="biscuit-visually-hidden"
        > (opens in a new tab)</span></a>
    {{else}}
      <span ...attributes>{{yield}}</span>
    {{/if}}
  {{/let}}
</template>

export const BiscuitPerson: TOC<{
  Element: HTMLElement
  Args: { person: Person; url?: string }
}> = <template>
  <div class="biscuit biscuit-record biscuit-person" data-biscuit-record="person" ...attributes>
    {{#let (safeUrl @person.avatarUrl) as |avatar|}}
      {{#if avatar}}
        <img class="biscuit-person__avatar" src={{avatar}} alt="" width="32" height="32" data-biscuit-avatar />
      {{/if}}
    {{/let}}
    <BiscuitExternalLink @url={{@url}} class="biscuit-record__title" data-biscuit-title>{{@person.name}}</BiscuitExternalLink>
    {{#if @person.handle}}
      <span class="biscuit-record__meta" data-biscuit-handle>{{@person.handle}}</span>
    {{/if}}
    {{#if @person.email}}
      <span class="biscuit-record__meta" data-biscuit-email>{{@person.email}}</span>
    {{/if}}
    {{#if @person.bot}}
      <span class="biscuit-kind" data-biscuit-bot>Bot</span>
    {{/if}}
  </div>
</template>

export const BiscuitMessage: TOC<{
  Element: HTMLElement
  Args: { message: Message; url?: string }
}> = <template>
  <div class="biscuit biscuit-record biscuit-message" data-biscuit-record="message" ...attributes>
    <p class="biscuit-record__meta">
      {{#if @message.author}}
        <span data-biscuit-author>{{refText @message.author}}</span>
      {{/if}}
      {{#if @message.sentAt}}
        <time datetime={{@message.sentAt}} data-biscuit-time>{{formatTime @message.sentAt}}</time>
      {{/if}}
    </p>
    <p class="biscuit-value biscuit-message__body" data-biscuit-body>{{@message.body}}</p>
    {{#if (safeUrl @url)}}
      <BiscuitExternalLink @url={{@url}}>Open the message</BiscuitExternalLink>
    {{/if}}
  </div>
</template>

export const BiscuitThread: TOC<{
  Element: HTMLElement
  Args: { thread: Thread; url?: string }
}> = <template>
  <div class="biscuit biscuit-record biscuit-thread" data-biscuit-record="thread" ...attributes>
    <BiscuitExternalLink @url={{@url}} class="biscuit-record__title" data-biscuit-title>
      {{#if @thread.title}}{{@thread.title}}{{else}}Thread{{/if}}
    </BiscuitExternalLink>
    <p class="biscuit-record__meta">
      {{#if @thread.container}}
        <span data-biscuit-container>In {{@thread.container}}</span>
      {{/if}}
      {{#if @thread.author}}
        <span data-biscuit-author>{{refText @thread.author}}</span>
      {{/if}}
      {{#if @thread.startedAt}}
        <time datetime={{@thread.startedAt}} data-biscuit-time>{{formatTime @thread.startedAt}}</time>
      {{/if}}
      {{#if @thread.resolved}}
        <span class="biscuit-kind" data-biscuit-resolved>Resolved</span>
      {{/if}}
    </p>
  </div>
</template>

export const BiscuitWorkItem: TOC<{
  Element: HTMLElement
  Args: { item: WorkItem; url?: string }
}> = <template>
  <div
    class="biscuit biscuit-record biscuit-work-item"
    data-biscuit-record="work-item"
    data-biscuit-state={{@item.state}}
    ...attributes
  >
    <BiscuitExternalLink @url={{@url}} class="biscuit-record__title" data-biscuit-title>
      {{#if @item.key}}<span class="biscuit-work-item__key" data-biscuit-key>{{@item.key}}</span>{{/if}}
      {{@item.title}}
    </BiscuitExternalLink>
    <p class="biscuit-record__meta">
      <span class="biscuit-status" data-biscuit-work-state>{{workState @item}}</span>
      <span data-biscuit-kind-name>{{@item.kind}}</span>
    </p>
    {{#if @item.labels.length}}
      <ul class="biscuit-work-item__labels" aria-label="Labels">
        {{#each @item.labels as |name|}}
          <li class="biscuit-kind" data-biscuit-label>{{name}}</li>
        {{/each}}
      </ul>
    {{/if}}
    {{#if @item.body}}
      <p class="biscuit-value biscuit-work-item__body" data-biscuit-body>{{@item.body}}</p>
    {{/if}}
  </div>
</template>

export const BiscuitRepo: TOC<{
  Element: HTMLElement
  Args: { repo: Repo; url?: string }
}> = <template>
  <div class="biscuit biscuit-record biscuit-repo" data-biscuit-record="repo" ...attributes>
    <BiscuitExternalLink @url={{@url}} class="biscuit-record__title" data-biscuit-title>
      {{#if @repo.fullName}}{{@repo.fullName}}{{else}}{{@repo.name}}{{/if}}
    </BiscuitExternalLink>
    <p class="biscuit-record__meta">
      <span class="biscuit-kind" data-biscuit-visibility>{{if @repo.private "Private" "Not private"}}</span>
      {{#if @repo.defaultBranch}}
        <span data-biscuit-branch>Default branch: {{@repo.defaultBranch}}</span>
      {{/if}}
    </p>
    {{#if @repo.description}}
      <p class="biscuit-value" data-biscuit-description>{{@repo.description}}</p>
    {{/if}}
  </div>
</template>

export interface BiscuitRecordSignature {
  Element: HTMLElement
  Args: {
    /** A record of the mirror. A `StoredRecord` fits. */
    record: MirrorRecord
  }
  Blocks: {
    /** Replaces the view of a record that has no shared type. */
    other: [record: MirrorRecord]
  }
}

/** Picks the view of the shared type of a record. A record with none gets a plain view. */
export class BiscuitRecord extends Component<BiscuitRecordSignature> {
  private shared<T extends NonNullable<MirrorRecord['shared']>['type']>(
    type: T,
  ): Extract<NonNullable<MirrorRecord['shared']>, { type: T }> | undefined {
    const shared = this.args.record.shared
    return shared?.type === type
      ? (shared as Extract<NonNullable<MirrorRecord['shared']>, { type: T }>)
      : undefined
  }

  get person(): Person | undefined {
    return this.shared('person')
  }
  get message(): Message | undefined {
    return this.shared('message')
  }
  get thread(): Thread | undefined {
    return this.shared('thread')
  }
  get workItem(): WorkItem | undefined {
    return this.shared('work-item')
  }
  get repo(): Repo | undefined {
    return this.shared('repo')
  }

  get title(): string {
    const { record } = this.args
    return record.title ?? `${record.type} ${record.id}`
  }

  <template>
    {{#if this.person}}
      <BiscuitPerson @person={{this.person}} @url={{@record.url}} ...attributes />
    {{else if this.message}}
      <BiscuitMessage @message={{this.message}} @url={{@record.url}} ...attributes />
    {{else if this.thread}}
      <BiscuitThread @thread={{this.thread}} @url={{@record.url}} ...attributes />
    {{else if this.workItem}}
      <BiscuitWorkItem @item={{this.workItem}} @url={{@record.url}} ...attributes />
    {{else if this.repo}}
      <BiscuitRepo @repo={{this.repo}} @url={{@record.url}} ...attributes />
    {{else}}
      <div class="biscuit biscuit-record" data-biscuit-record="other" ...attributes>
        {{#if (has-block "other")}}
          {{yield @record to="other"}}
        {{else}}
          <BiscuitExternalLink @url={{@record.url}} class="biscuit-record__title" data-biscuit-title>{{this.title}}</BiscuitExternalLink>
          <p class="biscuit-record__meta">
            <span data-biscuit-connector-name>{{@record.connector}}</span>
            <span data-biscuit-type>{{@record.type}}</span>
          </p>
        {{/if}}
      </div>
    {{/if}}
  </template>
}
