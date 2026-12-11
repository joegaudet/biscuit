# Calendar, booking and meetings: plan

Status: draft for review · 2026-12-11 · Owner: Joe Gaudet

This plan has two tracks. Track A adds calendars and booking to Biscuit. Track B adds meetings to
Inlay. Track B belongs in the Inlay repo: move sections B and the shared parts there when this
plan is agreed.

## Summary

- **Track A (Biscuit).** Add an `event` shared type, a small iCalendar package, and calendar
  connectors: CalDAV with CardDAV, then Microsoft Graph. Then build a booking app
  on top of them.
- **Track B (Inlay).** Add a `meeting` kind to Inlay: a call with audio, video and screen share,
  next to the co-edited documents that Inlay has today. Google Meet is the reference for the feature
  set.
- **No Google.** No part of the meeting platform or the booking app uses a Google service.
  Google Meet is only a reference for the feature list. The booking app works with CalDAV and
  Microsoft Graph, and puts an Inlay meeting on each event.
- **Corporate livery.** The company that hosts it sets the name, the logo, the colours, the
  domain and the email texts. No Workbench or Inlay brand shows to a guest unless the host wants
  it.
- **Hosted anywhere.** The same containers run on your own servers or on rented servers.

## Decisions

- DEC-1 Calendars, contacts and Microsoft Graph are Biscuit connectors. (Agreed 2026-12-11.)
- DEC-2 WebRTC meetings go in Inlay, the co-edited document library. (Decided by Joe, 2026-12-11.)
- DEC-3 Google Meet is a reference for the feature list only. Inlay does not copy its look or
  its name, and nothing calls a Google service. (Decided by Joe, 2026-12-11.)
- DEC-4 Inlay does not write a media server. Up to 4 people connect peer to peer. A larger
  meeting uses a self-hosted open-source media server (recommended: LiveKit; see OQ-3).
- DEC-5 No connector for Exchange Web Services. Microsoft Graph covers Exchange Online.
  (Assumption: no on-premises Exchange. See OQ-5.)
- DEC-6 No converters for Word or Excel files.
- DEC-7 No Google in the meeting platform or the booking app: no Meet links, no Google STUN
  servers, no Google fonts, analytics or sign-in. One limit to know: in Chrome, the WebRTC code
  of the browser is Google's. That is the browser, not a service, and no data goes to Google.
- DEC-8 The first calendar connectors are CalDAV with CardDAV, and Microsoft Graph. A Google
  Calendar connector is optional and later: it lets a guest or an owner who uses Google connect
  a calendar. The booking app must work with it turned off. (Assumption: see OQ-1.)
- DEC-9 Livery is configuration, not a fork: one theme file and one set of texts.
- DEC-10 One deployment unit: containers for the app server, Dovetail, the media server with
  TURN, and Postgres. It runs with one command on one server. The same images run on a rented
  host.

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

## Track A: calendars and booking in Biscuit

### Design

- **`event` shared type.** Fields: title, start, end, time zone, all-day, recurrence rule,
  organizer and attendees (person refs, each with a response), location, meeting URL, status,
  calendar. Free and busy time is a query, not a type.
- **`@biscuit-ts/ical`.** iCalendar and vCard: parse, write, expand a recurrence rule in a time
  zone. No dependency on the runtime, so the booking app and Inlay can use it.
- **Connectors.** Each maps its calendars and events to `event`, and its contacts to `person`.
  - CalDAV and CardDAV: one hand-written protocol connector. It polls with the sync token of
    the protocol. The server URL is a per-connection setting, so the host app must allow it with
    `canSetConnectionSettings`.
  - Microsoft Graph: generated from its OpenAPI document. Scope the first version to calendar,
    mail and contacts.
  - Google Calendar: optional and later (DEC-8). It needs a codegen reader for the Google
    discovery format.
- **Tools.** `biscuit_free_busy` (people, a time range → busy blocks, across connectors) and
  `biscuit_find_time` (people, a length, a range → open slots). Creating an event is a `public`
  action: other people see it.
- **Meeting providers.** A small interface: `createMeeting(event) → { url, provider }`. First:
  an Inlay meeting. Teams through Graph is optional. Until Track B works, a booking has a
  location text and no link.
- **Booking app.** A new repo and a new family app. It is a host app of Biscuit:
  - An owner connects calendars and makes booking pages (length, hours, buffers, notice).
  - A public page shows open slots. A visitor picks one and gives a name and an email.
  - The app writes the event with the owner's connection, adds a meeting link, and sends the
    invitation through the calendar service.
  - The visitor is not a Biscuit caller. The app's own policy allows exactly one action for a
    valid slot, with rate limits. Nothing else is reachable from the public page.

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
- WI-A6 Booking app: scaffold, owner pages, public page, policy, emails, guide and site.
- WI-A7 Livery for the booking app: the theme file, the texts, the email templates, the domain.
- WI-A8 Meeting provider interface. The Inlay provider comes in WI-B9.
- WI-A9 Optional, later: the Google discovery reader and a Google Calendar connector.

Order: A1 and A2, then A3 → A5 → A8 → A6 → A7. A4 runs beside A6.

## Track B: meetings in Inlay

### Design

- **A `meeting` kind.** As each Inlay kind, it is a set of records in a CRDT document: the
  agenda, the chat, raised hands, reactions, the documents that are open in the meeting, and who
  is the host. Media is not in the document.
- **Media is local state plus a transport.** A Switchyard statechart holds the call of one
  client: lobby, joining, connected, reconnecting, left. This is the pattern of follow mode.
- **Two transports behind one interface.**
  - Mesh: each pair of peers connects directly. For up to 4 people. It needs only signaling and
    a TURN server.
  - Media server: for more people, and for recording later. The app gets a short-lived token
    from its own backend.
- **Signaling.** Add one frame to the Dovetail protocol: a small, short-lived message from one
  peer to another peer in the same room, relayed and not stored, with limits. Inlay uses it for
  offers, answers and candidates. This is a change in Dovetail and needs its own decision there.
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

- WI-B1 Spike: a 2-person call over the new Dovetail frame, in the Inlay test app. Decide mesh
  limits and the media server from what it shows.
- WI-B2 Dovetail: the peer message frame, with limits and tests. (Dovetail repo.)
- WI-B3 `@inlay-ts/meeting` core: the `meeting` kind, the call statechart, the transport
  interface, the mesh transport.
- WI-B4 Ember components and harnesses: the pre-join check, the grid, the controls, chat, hands.
- WI-B5 Knock and admit, host controls, and the auth hook that enforces them on the server.
- WI-B6 Documents in a meeting, and present with follow mode.
- WI-B7 Media server transport and the token endpoint.
- WI-B8 The deployment unit (DEC-10) and two hosting recipes: your own server, and a rented
  host. Run each one time for real, with a call between two networks.
- WI-B9 Biscuit connector for Inlay meetings, and Inlay as a meeting provider of the booking app.
- WI-B10 Livery: tokens, the text catalog, the theme file, and a test that a themed build shows
  no default brand.
- WI-B11 A test that a meeting page makes no request to a host outside the deployment.
- WI-B12 Guide pages, demo and site updates, in the Inlay repo.

Order: B1, then B2 → B3 → B4 → B5 → B6. B7 and B8 follow. B9 needs A8.

## Where the tracks meet

- The booking app creates a meeting through the provider interface (WI-A8). Inlay becomes the
  provider in WI-B9. Before that, a booking has no meeting link.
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
  narrow policy are part of WI-A6, not a later step.
- **Scope.** Track B is the largest piece of work in this plan by far.

## Open questions

- OQ-1 Does "no Google" also rule out an optional Google Calendar connector for people whose
  calendar is at Google? This plan keeps it optional and later (DEC-8).
- OQ-2 The name and the repo of the booking app.
- OQ-3 The media server: LiveKit (one binary, has its own TURN) or mediasoup (a Node library)?
  WI-B1 gives the facts. Recommendation: LiveKit.
- OQ-4 May Dovetail get the peer message frame (WI-B2)? If not, Inlay needs its own signaling
  socket.
- OQ-5 Is on-premises Exchange needed? If yes, it is a separate connector.
- OQ-6 Does the booking app take payments or team round-robin in its first version? This plan
  assumes no.
- OQ-7 Which goes first if only one track can run? With no Meet links, booking has no meeting
  link until Track B works. Recommendation: start B1 to B3 and A1 to A3 together.
- OQ-8 Who is the customer of the livery: one company for itself, or a host that serves many
  companies, each with its own brand? This plan assumes one brand for each deployment.
- OQ-9 "Remote infra": a rented server that you control (assumed), or a hosted service that
  someone else runs for you?

## Changelog

- 2026-12-11 · Drafted after the discussion of CalDAV, Exchange, booking and meetings.
- 2026-12-11 · No Google (DEC-7, DEC-8), corporate livery (DEC-9), one deployment unit (DEC-10).
