// The reviewed actions. A person checked each entry here: the title, the description for a
// model, the risk and the pagination. `applyOverrides` puts them on the generated operation
// and sets `generated: false`. Each other action keeps the text of the SDK and `generated: true`.
import type { ConnectionKind, Pagination, RestOperation, Risk } from '@biscuit-ts/core'

export interface Override {
  readonly title: string
  readonly description: string
  readonly risk: Risk
  readonly pagination?: Pagination
}

const cursor = (itemsPath: string): Pagination => ({
  style: 'cursor',
  cursorParam: 'cursor',
  nextPath: 'response_metadata.next_cursor',
  itemsPath,
})
const pages: Pagination = { style: 'page', pageParam: 'page', sizeParam: 'count' }

const TS =
  'A message is named by its channel id and its `ts` (for example `1712345678.000200`). ' +
  'Pass `ts` as a string, with each digit.'

export const OVERRIDES: Readonly<Record<string, Override>> = {
  // ── identity ──
  'slack.auth.test': {
    title: 'Check the token',
    description:
      'Returns the workspace, the user and the bot that the connection acts as. Changes nothing. ' +
      'Use it to learn your own user id.',
    risk: 'read',
  },
  'slack.team.info': {
    title: 'Get the workspace',
    description: 'Returns the name, the domain and the icon of the workspace.',
    risk: 'read',
  },

  // ── channels ──
  'slack.conversations.list': {
    title: 'List channels',
    description:
      'Lists the conversations of the workspace. `types` is a comma list of `public_channel`, ' +
      '`private_channel`, `mpim` and `im`; the default is public channels only. Set ' +
      '`exclude_archived` to leave out archived channels. Results come in pages: pass ' +
      '`response_metadata.next_cursor` as `cursor` to read the next page.',
    risk: 'read',
    pagination: cursor('channels'),
  },
  'slack.conversations.info': {
    title: 'Get a channel',
    description:
      'Returns one conversation by its id: name, topic, purpose, privacy and archive state.',
    risk: 'read',
  },
  'slack.conversations.members': {
    title: 'List the members of a channel',
    description: 'Returns the user ids of the members of one conversation, in pages.',
    risk: 'read',
    pagination: cursor('members'),
  },
  'slack.conversations.history': {
    title: 'Read the messages of a channel',
    description:
      'Returns the messages of one conversation, newest first. Limit the time range with ' +
      '`oldest` and `latest` (Unix timestamps as strings). Thread replies are not included: ' +
      'read them with `slack.conversations.replies`. The connection must be a member of the channel.',
    risk: 'read',
    pagination: cursor('messages'),
  },
  'slack.conversations.replies': {
    title: 'Read a thread',
    description:
      'Returns the root message of a thread and its replies, oldest first. `ts` is the ' +
      '`thread_ts` of the root message.',
    risk: 'read',
    pagination: cursor('messages'),
  },
  'slack.conversations.create': {
    title: 'Create a channel',
    description:
      'Creates a public channel, or a private one with `is_private: true`. The name must be ' +
      'lower case with no spaces, 80 characters at most. Each member of the workspace can see a ' +
      'public channel.',
    risk: 'public',
  },
  'slack.conversations.rename': {
    title: 'Rename a channel',
    description: 'Changes the name of a channel. Each member sees the new name.',
    risk: 'public',
  },
  'slack.conversations.archive': {
    title: 'Archive a channel',
    description:
      'Archives a channel. Nobody can post in it after that, and it leaves the channel list of ' +
      'each member. `slack.conversations.unarchive` brings it back.',
    risk: 'destructive',
  },
  'slack.conversations.unarchive': {
    title: 'Unarchive a channel',
    description: 'Brings an archived channel back for its members.',
    risk: 'public',
  },
  'slack.conversations.invite': {
    title: 'Invite people to a channel',
    description:
      'Adds users to a channel. `users` is a comma list of user ids, 1000 at most. Each ' +
      'invited person and each member sees it.',
    risk: 'public',
  },
  'slack.conversations.join': {
    title: 'Join a channel',
    description: 'Adds the connection itself to a public channel. The members see the join.',
    risk: 'public',
  },
  'slack.conversations.setTopic': {
    title: 'Set the topic of a channel',
    description: 'Changes the topic of a channel. Slack posts a note about it in the channel.',
    risk: 'public',
  },
  'slack.conversations.open': {
    title: 'Open a direct message',
    description:
      'Opens a direct message with one user, or a group message with a comma list of ' +
      '`users`, and returns its channel id. Nobody is told until a message is sent. Use the ' +
      'returned id with `slack.chat.postMessage`.',
    risk: 'write',
  },

  // ── messages ──
  'slack.chat.postMessage': {
    title: 'Post a message',
    description:
      'Posts a message to a channel, a private group or a direct message. Pass `channel` (an ' +
      'id) and `text`. `text` uses Slack mrkdwn: `*bold*`, `_italic_`, `<https://url|label>`, ' +
      '`<@U123>` to mention a user. To answer in a thread, pass the `ts` of the root message ' +
      'as `thread_ts`. `blocks` is optional rich layout; keep `text` as the fallback. Each ' +
      'member of the channel sees the message.',
    risk: 'public',
  },
  'slack.chat.update': {
    title: 'Edit a message',
    description: `Changes the text or the blocks of a message that the connection posted. ${TS} Each reader sees the edit.`,
    risk: 'public',
  },
  'slack.chat.delete': {
    title: 'Delete a message',
    description: `Deletes a message for each reader. It cannot be undone. ${TS}`,
    risk: 'destructive',
  },
  'slack.chat.postEphemeral': {
    title: 'Post a message that one person sees',
    description:
      'Posts a message in a channel that only the user in `user` can see. It is not stored: it ' +
      'goes away when that person reloads Slack. That person is another person, so the risk is ' +
      '`public`.',
    risk: 'public',
  },
  'slack.chat.scheduleMessage': {
    title: 'Schedule a message',
    description:
      'Posts a message to a channel at a later time. `post_at` is a Unix time in seconds, ' +
      '120 days ahead at most. `slack.chat.deleteScheduledMessage` cancels it before that time.',
    risk: 'public',
  },
  'slack.chat.getPermalink': {
    title: 'Get the link of a message',
    description:
      'Returns the permanent URL of one message. Pass `channel` and `message_ts`. Changes nothing.',
    risk: 'read',
  },

  // ── reactions and pins ──
  'slack.reactions.add': {
    title: 'Add a reaction',
    description:
      'Adds an emoji reaction to a message. `name` is the emoji name with no colons, for ' +
      'example `thumbsup`. `timestamp` is the `ts` of the message. Each reader sees it.',
    risk: 'public',
  },
  'slack.reactions.remove': {
    title: 'Remove a reaction',
    description: 'Removes a reaction that the connection added to a message. `name` has no colons.',
    risk: 'public',
  },
  'slack.reactions.get': {
    title: 'Get the reactions of a message',
    description: 'Returns one message with each reaction on it and who added it.',
    risk: 'read',
  },
  'slack.pins.add': {
    title: 'Pin a message',
    description: 'Pins a message to its channel. Each member sees the pin.',
    risk: 'public',
  },
  'slack.pins.remove': {
    title: 'Unpin a message',
    description: 'Removes the pin of a message. `slack.pins.add` puts it back.',
    risk: 'public',
  },
  'slack.pins.list': {
    title: 'List the pins of a channel',
    description: 'Returns the messages and files that are pinned to one channel.',
    risk: 'read',
  },

  // ── people ──
  'slack.users.list': {
    title: 'List users',
    description:
      'Lists the people and the bots of the workspace, in pages. A deleted user has ' +
      '`deleted: true`. The email is in `profile.email` when the token has `users:read.email`.',
    risk: 'read',
    pagination: cursor('members'),
  },
  'slack.users.info': {
    title: 'Get a user',
    description: 'Returns one user by id: name, profile, time zone, and whether it is a bot.',
    risk: 'read',
  },
  'slack.users.lookupByEmail': {
    title: 'Find a user by email',
    description:
      'Returns the user with that email address. Needs the scope `users:read.email`. Slack ' +
      'answers `users_not_found` when no user has it.',
    risk: 'read',
  },
  'slack.users.profile.get': {
    title: 'Get the profile of a user',
    description: 'Returns the profile fields of a user: display name, title, status, email.',
    risk: 'read',
  },
  'slack.usergroups.list': {
    title: 'List user groups',
    description: 'Lists the user groups (`@team` handles) of the workspace.',
    risk: 'read',
  },

  // ── search and files ──
  'slack.search.messages': {
    title: 'Search messages',
    description:
      'Searches the messages that the user of the token can see. `query` takes Slack search ' +
      'syntax: `in:#channel`, `from:@user`, `before:2026-01-31`, quoted phrases. Works with a ' +
      'user connection only, never with a bot token.',
    risk: 'read',
    pagination: pages,
  },
  'slack.search.all': {
    title: 'Search messages and files',
    description:
      'Searches messages and files in one call, with Slack search syntax. Works with a user ' +
      'connection only.',
    risk: 'read',
    pagination: pages,
  },
  'slack.files.list': {
    title: 'List files',
    description: 'Lists files, with filters for a channel, a user, a time range and file types.',
    risk: 'read',
    pagination: pages,
  },
  'slack.files.info': {
    title: 'Get a file',
    description: 'Returns one file by id, with its comments and where it is shared.',
    risk: 'read',
  },
  'slack.files.delete': {
    title: 'Delete a file',
    description: 'Deletes a file for each reader. It cannot be undone.',
    risk: 'destructive',
  },

  // ── other common writes ──
  'slack.bookmarks.add': {
    title: 'Add a bookmark to a channel',
    description: 'Adds a link to the bookmark bar of a channel. Each member sees it.',
    risk: 'public',
  },
  'slack.reminders.add': {
    title: 'Create a reminder',
    description:
      'Creates a reminder for the user of the token. `time` is a Unix time, a number of ' +
      'seconds from now, or text such as `in 15 minutes`. Works with a user connection.',
    risk: 'write',
  },
}

/** Methods that only a user token can call: the admin API and search. From the Slack docs. */
const USER_ONLY = /^slack\.(admin|search)\./

export function identitiesOf(name: string): readonly ConnectionKind[] | undefined {
  return USER_ONLY.test(name) ? ['user'] : undefined
}

/** `true` for an action of the admin API (`admin.*`): Enterprise Grid, org-level user token. */
export function isAdminAction(name: string): boolean {
  return name.startsWith('slack.admin.')
}

/** Puts the reviewed text, risk and pagination on a generated operation. */
export function applyOverrides(operation: RestOperation): RestOperation {
  const override = OVERRIDES[operation.name]
  const identities = identitiesOf(operation.name)
  return {
    ...operation,
    ...(override ? { ...override, generated: false } : {}),
    ...(identities ? { identities } : {}),
  }
}
