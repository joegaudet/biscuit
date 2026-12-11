import type { Message, Person, Repo, Thread, WorkItem } from '@biscuit-ts/core'
import {
  BiscuitExternalLink,
  BiscuitMessage,
  BiscuitPerson,
  BiscuitRepo,
  BiscuitThread,
  BiscuitWorkItem,
} from '@biscuit-ts/ember'

// The five shared types. A connector maps its native records onto them.
const person: Person = { type: 'person', name: 'Ada Lovelace', handle: 'ada', email: 'ada@acme.test' }
const author = { connector: 'slack', type: 'user', id: 'U0ADA' }
const item: WorkItem = {
  type: 'work-item',
  kind: 'pull-request',
  key: 'acme/app#42',
  title: 'Retry the webhook after a 429',
  state: 'open',
  labels: ['bug'],
}
const message: Message = {
  type: 'message',
  body: 'Who can review <b>this</b> today?', // text of a service is never markup
  author,
  sentAt: '2026-12-11T09:30:00Z',
}
const thread: Thread = { type: 'thread', title: 'Release 4.2', container: '#releases', resolved: true }
const repo: Repo = { type: 'repo', name: 'app', fullName: 'acme/app', private: true, defaultBranch: 'main' }

<template>
  <div class="demo-records" data-records-demo>
    <BiscuitWorkItem @item={{item}} @url="https://github.com/acme/app/pull/42" />
    <BiscuitMessage @message={{message}} />
    <BiscuitThread @thread={{thread}} />
    <BiscuitPerson @person={{person}} />
    <BiscuitRepo @repo={{repo}} @url="https://github.com/acme/app" />
    <p>
      <BiscuitExternalLink @url="https://github.com/acme/app">A safe link</BiscuitExternalLink>
      ·
      <BiscuitExternalLink @url="javascript:alert(1)">Not a link: the address is not http</BiscuitExternalLink>
    </p>
  </div>
</template>
