# Calendar, booking and meetings: plan

Status: draft for review · 2026-12-11 · Owner: Joe Gaudet

This plan has three tracks. Track A adds calendars to Biscuit. Track B adds meetings and booking
to Inlay. Track C adds WebRTC to Dovetail. Track B belongs in the Inlay repo: move sections B and the shared parts there when this
plan is agreed.

## Summary

- **Track A (Biscuit).** Add an `event` shared type, a small iCalendar package, and calendar
  connectors: CalDAV with CardDAV, Microsoft Graph and Google Calendar.
- **Track B (Inlay).** Add a `meeting` kind to Inlay: a call with audio, video and screen share,
  next to the co-edited documents that Inlay has today. Add a booking module that puts an Inlay
  meeting on each event. Google Meet is the reference for the feature list.
- **Track C (Dovetail).** Add WebRTC to Dovetail: signaling, a call core, and data channels that
  sync documents between peers.
- **No Google in a meeting.** The meeting platform uses no Google service. A person can still
  connect a Google calendar.
- **Corporate livery.** The company that hosts it sets the name, the logo, the colours, the
  domain and the email texts. No Workbench or Inlay brand shows to a guest unless the host wants
  it.
- **Hosted anywhere.** The same containers run on your own servers or on rented servers.

## Decisions

- DEC-1 Calendars, contacts and Microsoft Graph are Biscuit connectors. (Agreed 2026-12-11.)
- DEC-2 WebRTC meetings go in Inlay, the co-edited document library. (Decided by Joe, 2026-12-11.)
- DEC-3 Google Meet is a reference for the feature list only. Inlay does not copy its look or
  its name, and nothing calls a Google service. (Decided by Joe, 2026-12-11.)
- DEC-4 No one writes a media server. Up to 4 people connect peer to peer. A larger meeting
  uses LiveKit, self-hosted. (Decided by Joe, 2026-12-11.)
- DEC-5 No connector for Exchange Web Services. Microsoft Graph covers Exchange Online.
  (Assumption: no on-premises Exchange. See OQ-1.)
- DEC-6 No converters for Word or Excel files.
- DEC-7 No Google in the meeting platform: no Meet links, no Google STUN
  servers, no Google fonts, analytics or sign-in. One limit to know: in Chrome, the WebRTC code
  of the browser is Google's. That is the browser, not a service, and no data goes to Google.
- DEC-8 Calendar connectors: CalDAV with CardDAV, Microsoft Graph and Google Calendar ship
  together. Only the meeting platform is free of Google (DEC-7): a person can connect a Google
  calendar, and a booking can write to it. (Decided by Joe, 2026-12-11.)
- DEC-9 Livery is configuration, not a fork: one theme file and one set of texts. The first
  version has one brand for each deployment. Each record, room and theme has a tenant id from
  the start, so that many brands in one deployment can follow with no rewrite. (Decided by Joe.)
- DEC-10 One deployment unit: containers for the app server, Dovetail, LiveKit with TURN, and
  Postgres. It runs with one command on your own server or on a rented server that you control.
  There is no hosted service. (Decided by Joe.)
- DEC-11 Dovetail gets WebRTC support, in three parts: signaling, the call core (peer
  connections, the call statechart, the mesh transport), and data channels that sync documents
  and presence directly between peers. (Decided by Joe, 2026-12-11.)
- DEC-12 Booking is a module of Inlay, not an app: packages that a host app adds. It ships
  with the meeting module. It uses Biscuit through the host app. (Decided by Joe, 2026-12-11.)
- DEC-13 The tracks start together. (Decided by Joe, 2026-12-11.)

## Facts checked in the repos (2026-12-11)

- Biscuit has five shared types: person, message, thread, work item, repo. An event fits none.
- Biscuit codegen reads OpenAPI and GraphQL. It has no reader for the Google discovery format.
- Inlay is a library, not an app. Each kind of document is a set of records with a string rank,
  synced through a Dovetail CRDT engine. It has 9 kinds, presence, and follow mode on a
  Switchyard statechart.
- The Inlay demo relay is a Dovetail server on Vercel Functions. A media server cannot run
  there: it needs a long-lived process and UDP.
- The Dovetail protocol has these frames: hello, welcome, join, leave, doc-sync, doc-update,
  awareness, feed, write, ack, reject, ping, pong, error. No frame sends a message to one peer.
  WebRTC signaling needs that.

Not checked: the current state of the Google, Microsoft and LiveKit APIs. Each connector work
item starts with that check.

## Track A: calendars in Biscuit

### Design

- **`event` shared type.** Fields: title, start, end, time zone, all-day, recurrence rule,
  organizer and attendees (person refs, each with a response), location, meeting URL, status,
  calendar. Free and busy time is a query, not a type.
- **`@biscuit-ts/ical`.** iCalendar and vCard: parse, write, expand a recurrence rule in a time
  zone. No dependency on the runtime, so the booking module and Inlay can use it.
- **Connectors.** Each maps its calendars and events to `event`, and its contacts to `person`.
  - CalDAV and CardDAV: one hand-written protocol connector. It polls with the sync token of
    the protocol. The server URL is a per-connection setting, so the host app must allow it with
    `canSetConnectionSettings`.
  - Microsoft Graph: generated from its OpenAPI document. Scope the first version to calendar,
    mail and contacts.
  - Google Calendar: generated. It needs a codegen reader for the Google discovery format.
- **Tools.** `biscuit_free_busy` (people, a time range → busy blocks, across connectors) and
  `biscuit_find_time` (people, a length, a range → open slots). Creating an event is a `public`
  action: other people see it.
- **Meeting providers.** A small interface: `createMeeting(event) → { url, provider }`. First:
  an Inlay meeting. Teams through Graph is optional. Until Track B works, a booking has a
  location text and no link.
- **Booking.** It is in Track B (DEC-12). Track A gives it the connectors, the tools and
  the provider interface.

### Requirements

- FR-A1 A query for events in a time range returns each occurrence of a recurring event one
  time, in the time zone that the caller asks for.
- FR-A2 `biscuit_free_busy` joins the calendars of one person across connectors.
- FR-A3 An event that an agent creates waits for approval under the default sample policy.
- FR-A4 Two visitors cannot book the same slot: the second gets a clear message.
- FR-A5 A booking page never shows the title or the attendees of an existing event: only busy
  or free.
- NFR-A1 No test calls a live service. Each connector passes the 20 conformance checks.
- NFR-A2 Recurrence expansion has tests for daylight-saving changes and for each exception form.

### Work items

- WI-A1 `event` shared type in core, store projection, Ember and Marquetry cards, Millwork
  schema. Record the change in the Biscuit plan.
- WI-A2 `@biscuit-ts/ical`.
- WI-A3 CalDAV and CardDAV connector. Test against two real open-source servers in containers.
- WI-A4 Microsoft Graph connector (calendar, mail, contacts). Verify against a live test
  account before any release (see Risks).
- WI-A5 `biscuit_free_busy` and `biscuit_find_time`.
- WI-A6 Codegen reader for the Google discovery format, and the Google Calendar connector.
- WI-A7 Meeting provider interface. The Inlay provider comes in Track B.

Order: A1 and A2, then A3 → A5 → A7. A4 and A6 run beside them.

## Track B: meetings and booking in Inlay

### Design

- **A `meeting` kind.** As each Inlay kind, it is a set of records in a CRDT document: the
  agenda, the chat, raised hands, reactions, the documents that are open in the meeting, and who
  is the host. Media is not in the document.
- **The call comes from Dovetail.** Track C gives the call statechart, the mesh transport and
  signaling. Inlay adds the `meeting` kind, the LiveKit transport for larger meetings, and the
  components.
- **Booking.** A module: `@inlay-ts/booking`. A host app adds it, as it adds each Inlay kind.
  - Components: the owner pages (connect calendars, make booking pages with length, hours,
    buffers and notice) and the public page (open slots, a form for a name and an email).
  - A server part that the host app mounts next to its Biscuit handler: it reads free and busy
    time, checks the slot, writes the event with the owner's connection, makes an Inlay meeting
    for it, and sends the invitation through the calendar service.
  - The visitor is not a Biscuit caller. The server part allows exactly one action for a valid
    slot, with rate limits. Nothing else is reachable from the public page.
- **Meetings are a module too.** `@inlay-ts/meeting` is packages. The deployment unit (DEC-10)
  is a small reference host app that mounts both modules, for a company with no app of its own.
- **What makes it an Inlay meeting.** A board, a whiteboard, slides, a poll or a sheet opens
  beside the call for each person, co-edited. "Present" is follow mode: each person follows the
  view of the presenter.
- **Livery.** Each component reads design tokens (colours, type, radius, logo) and a text
  catalog. The host sets them in one theme file. The join page, the emails and the browser tab
  show the brand of the host. The default theme is plain, with no Workbench brand.
- **Hosting.** One compose file starts the app server, Dovetail, the media server with TURN,
  and Postgres. The guide has two recipes that someone ran: your own server, and a rented host.
  All the traffic, the recordings and the data stay on the servers of the host. No third-party
  script or font loads in a meeting.

### Features (Google Meet is the reference for the list)

| Feature | First version | Later |
| --- | --- | --- |
| Check camera and microphone before joining | Yes | |
| Grid view and speaker view | Yes | |
| Mute, camera off, pick a device | Yes | |
| Screen share | Yes | |
| Chat, raised hand, reactions | Yes (records in the document) | |
| Knock to enter, host admits | Yes | |
| Host mutes or removes a person | Yes | |
| Open an Inlay document in the meeting | Yes | |
| Background blur | | Yes |
| Captions and transcripts | | Yes |
| Recording | | Yes (needs the media server) |
| Breakout rooms, dial-in by phone | | Not planned |

### Requirements

- FR-B1 Two people in one room see and hear each other in under 5 seconds on a normal network.
- FR-B2 A person who loses the network for 10 seconds returns to the call with no action.
- FR-B3 A person behind a firewall that blocks direct connections still connects, through TURN.
- FR-B4 A person who is not admitted gets no media and no document.
- FR-B5 Each control works with the keyboard and has a name for a screen reader.
- NFR-B1 Tests run with fake cameras and microphones in the browser. No test needs a person.
- NFR-B2 A 4-person mesh call works on a mid-range laptop. Measure it and record the numbers.
- NFR-B3 Tokens for the media server and for TURN live for minutes, and come from the backend of
  the app. No long-lived secret is in the browser.

### Work items

- WI-B1 `@inlay-ts/meeting` core: the `meeting` kind on the call core of Dovetail (WI-C3).
- WI-B2 Ember components and harnesses: the pre-join check, the grid, the controls, chat, hands.
- WI-B3 Knock and admit, host controls, and the auth hook that enforces them on the server.
- WI-B4 Documents in a meeting, and present with follow mode.
- WI-B5 LiveKit transport and the token endpoint.
- WI-B6 `@inlay-ts/booking`: the components, the server part, the policy, the emails, and the
  harnesses.
- WI-B7 Inlay as the meeting provider of the booking module, and a Biscuit connector for Inlay
  meetings.
- WI-B8 Livery for meetings and booking: tokens, the text catalog, the theme file, email
  templates, the tenant id on each record (DEC-9), and a test that a themed build shows no
  default brand.
- WI-B9 The reference host app and the deployment unit (DEC-10), with two hosting recipes: your
  own server, and a rented server. Run each one time for real, with a call between two networks.
- WI-B10 A test that a meeting page makes no request to a host outside the deployment.
- WI-B11 Guide pages, demo and site updates, in the Inlay repo.

Order: B1 → B2 → B3 → B4, after C3. B5 follows. B6 needs A5 and A7. B7 to B11 come last.

## Track C: WebRTC in Dovetail

This track belongs in the Dovetail repo. It needs an ADR there.

### Design

- **Signaling.** One new protocol frame: a small, short-lived message from one peer to another
  peer in the same room. The server relays it and does not store it. It has size and rate
  limits, and the auth hooks of the room apply.
- **Call core.** A package with no UI: peer connections with the standard negotiation pattern,
  a Switchyard statechart for one call (lobby, joining, connected, reconnecting, left), tracks
  for audio, video and screen, and the mesh transport. A transport interface lets Inlay add
  LiveKit.
- **Data channels.** A Dovetail transport that syncs documents and presence directly between
  peers. The server still does three things: it authenticates each peer, it relays signaling,
  and it keeps the saved copy of each document.
- **Trust.** Today the server can check each update (`validateUpdate`). An update that goes
  peer to peer skips that check. So the data channel transport is an option for each room, off
  by default, and a peer still sends each update to the server, which stays the authority. The
  ADR must settle this before code.
- **TURN.** The server gives short-lived TURN credentials to a peer that it authenticated.

### Requirements

- FR-C1 A peer cannot send a signal to a room that it did not join, or to a peer outside it.
- FR-C2 Two peers on a data channel converge on Yjs, Loro and Automerge, and pass the existing
  conformance suite.
- FR-C3 When the data channel drops, sync continues through the server with no lost update.
- FR-C4 An update that the server rejects is rolled back on each peer that got it directly.
- NFR-C1 The existing transports and adapters do not change behaviour. The frame is additive.
- NFR-C2 Tests run two browsers with fake media. No test needs a person.

### Work items

- WI-C1 ADR: the signal frame, the call core package, the data channel trust model.
- WI-C2 The signal frame in the protocol, the Node server and the client, with limits.
- WI-C3 The call core: negotiation, the statechart, tracks, the mesh transport, TURN
  credentials. A 2-person call in the Dovetail test app proves it.
- WI-C4 The data channel transport for documents and presence, with the fallback of FR-C3.
- WI-C5 Rollback of rejected updates (FR-C4), or the decision in the ADR that makes it unneeded.
- WI-C6 Support in the adapters where it is possible (Rails cable, PartyKit and others), or a
  clear statement of which adapters carry signals.
- WI-C7 Guide pages and a demo in the Dovetail repo.

Order: C1 → C2 → C3. C4 and C5 follow and do not block Track B. C6 and C7 come last.

## Where the tracks meet

- Track B builds on the call core of Track C (WI-C3), and on the connectors and tools of
  Track A (WI-A5, WI-A7).
- An Inlay meeting is an `event` in the mirror, through its Biscuit connector. An agent can then
  find the meeting, its chat and its documents.

## Risks

- **Live verification.** Biscuit has not run against any live service. Calendar writes send
  invitations to real people. Use test accounts, and verify WI-A4 live before a release.
- **Recurrence and time zones.** This is where calendar software breaks. WI-A2 gets the most
  tests.
- **Networks.** WebRTC fails in ways that tests on one machine do not show. WI-B8 must include
  a call between two real networks.
- **Cost of TURN and the media server.** Relayed video uses much bandwidth. Record the numbers
  in WI-B8.
- **Public booking page.** It is an unauthenticated write path. Rate limits, slot checks and a
  narrow policy are part of WI-B6, not a later step.
- **Peer-to-peer document sync.** It can skip the checks of the server (see Trust in Track C).
  This is the largest design risk in the plan.
- **Google review.** Calendar scopes can need a review by Google for a public app. Check the
  current rule before WI-A6 ships.
- **Scope.** Tracks B and C together are far larger than Track A.

## Open questions

- OQ-1 Is on-premises Exchange needed? If yes, it is a separate connector.
- OQ-2 Does the booking module take payments or team round-robin in its first version? This plan
  assumes no.
- OQ-3 The name of the meeting and booking product, if it is not "Inlay".
- OQ-4 Which Dovetail adapters must carry signals in the first version (WI-C6)?

## Answers from Joe (2026-12-11, second round)

These answers close the open questions. Where an answer and an older section differ, the answer
wins.

- ANS-1 (OQ-1) On-premises Exchange is needed now. An Exchange Web Services connector is part
  of Track A (WI-A8). This replaces DEC-5.
- ANS-2 (OQ-2) The booking module has two parts, in one module:
  - **Meeting bookings.** A user in the app picks people, the module finds a time that is free
    for all, reserves an Inlay meeting room, and makes the calendar event with the room link.
  - **Host bookings.** A public page where a guest takes a free slot of a host. It has team
    round-robin and payments in the first version.
- ANS-3 (OQ-4) The signal frame works on four paths in the first version: the Node WebSocket
  server, Rails (Action Cable), Django (Channels) and the Vercel demo relay. The Vercel relay
  carries signals for peer-to-peer calls only: it cannot run a media server.
- ANS-4 (OQ-3) No answer yet. The name stays "Inlay".

Changed and new work items:

- WI-A8 Exchange Web Services connector (calendar and contacts), for on-premises Exchange.
  It runs beside WI-A4 and WI-A6.
- WI-B6 now has both parts of ANS-2. The first slice on `claude/booking-module` is the host
  part without round-robin and payments.
- WI-B12 Meeting bookings: find a time for a set of people (on WI-A5), reserve the room, and
  write the event.
- WI-B13 Round-robin for host bookings: a pool of hosts and a fair assignment rule.
- WI-B14 Payments for host bookings, behind a provider interface. A booking that needs a
  payment is not confirmed before the payment is. The slot hold has a time limit.
- WI-C6 now names its adapters: Rails, Django and the Vercel demo relay (ANS-3).

New risk: **payments** on a public page with no login. The payment provider, the refund rule and
the hold time need a decision before WI-B14.

## Changelog

- 2026-12-11 · Drafted after the discussion of CalDAV, Exchange, booking and meetings.
- 2026-12-11 · No Google (DEC-7, DEC-8), corporate livery (DEC-9), one deployment unit (DEC-10).
- 2026-12-11 · Answers from Joe: WebRTC in Dovetail with data channels (Track C), Google Calendar
  ships with the others, livery for one brand now and many later, rented servers, LiveKit, booking
  in Inlay, the tracks start together.
- 2026-12-11 · Booking and meetings are modules, not apps (DEC-12). A reference host app mounts
  both.
- 2026-12-11 · Second round of answers from Joe: Exchange now (WI-A8), two kinds of booking
  with round-robin and payments (WI-B12 to WI-B14), and four signal paths (WI-C6).
