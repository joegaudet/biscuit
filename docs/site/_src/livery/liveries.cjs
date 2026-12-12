// Three fictional companies for the livery options. The names, marks and products are invented.
// Each livery sets the frame values (--app-*) and the hooks of biscuit.css (--biscuit-*). The
// hooks go on `.biscuit` itself: each component element sets the defaults again on its own
// `.biscuit` class, so a value on an ancestor does not reach it.

// The page bodies are the same for each company. A <slot> takes a component node from the guide.
const BODY = {
  connect: '<div style="max-width: 820px"><slot name="connect"></slot></div>',
  links: `<div class="lv-grid">
    <section class="lv-panel"><p class="lv-panel__title">Pull request</p><slot name="record"></slot></section>
    <section class="lv-panel"><slot name="linked"></slot></section></div>`,
  approval: '<div style="max-width: 820px"><slot name="approval"></slot></div>',
  approved: `<div class="lv-grid">
    <section class="lv-panel"><p class="lv-panel__title">#releases</p><slot name="messages"></slot></section>
    <section><slot name="approval"></slot></section></div>`,
}

function pages(p) {
  return Object.fromEntries(
    Object.entries(p).map(([screen, page]) => [screen, { ...page, body: BODY[screen] }]),
  )
}

const brindlemoor = {
  option: 'A',
  name: 'Brindlemoor',
  style: 'enterprise, calm',
  initials: 'MK',
  user: 'Mira Kovac',
  search: 'Search shipments, carriers, invoices',
  mark: `<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
    <rect width="28" height="28" rx="6" fill="#14b8a6"/>
    <path d="M7 11l7-4 7 4M7 17l7-4 7 4M7 23l7-4 7 4" fill="none" stroke="#0b2545" stroke-width="2.4"
      stroke-linejoin="round" stroke-linecap="round" transform="translate(0 -2)"/></svg>`,
  css: `
#livery-app, #livery-app .biscuit {
  --app-font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --app-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  --app-size: 14px; --app-pad: 1.25rem; --app-panel-pad: 1rem; --app-panel-radius: 6px;
  --app-bg: #f3f5f8; --app-text: #14213d; --app-muted: #4a5568; --app-line: #d5dbe3;
  --app-bar-bg: #0b2545; --app-bar-text: #ffffff; --app-bar-muted: #c6d3e3; --app-bar-line: #0b2545;
  --app-search-bg: #13315c; --app-avatar-bg: #14b8a6; --app-avatar-text: #0b2545;
  --app-nav-bg: #ffffff; --app-nav-text: #2d3748; --app-nav-active-bg: #e6f4f2; --app-nav-active-text: #0b5e57;
  --app-shadow: none; --app-btn-pad: 0.3rem 0.8rem; --app-crumb-sep: '›';
  --biscuit-text: #14213d; --biscuit-muted: #4a5568; --biscuit-surface: #ffffff;
  --biscuit-surface-alt: #f3f5f8; --biscuit-border: #b8c2cf; --biscuit-accent: #0f6e68;
  --biscuit-accent-text: #ffffff; --biscuit-radius: 6px; --biscuit-gap: 0.4rem;
}
#livery-app .lv-title { font-size: 1.45rem; }
#livery-app .biscuit-button:not(.biscuit-button--primary):not(.biscuit-button--danger) { color: #0b2545; }
`,
  pages: pages({
    connect: {
      crumbs: ['Settings', 'Workspace', 'Integrations'],
      title: 'Integrations',
      lead: 'Connect the tools of your team. The dispatch agent reads them to answer questions about loads.',
      nav: [
        ['item', 'Dashboard'],
        ['item', 'Shipments'],
        ['item', 'Carriers'],
        ['item', 'Invoices'],
        ['head', 'Admin'],
        ['item', 'Settings'],
        ['sub', 'Workspace'],
        ['sub', 'Integrations', 'current'],
        ['sub', 'Members'],
        ['sub', 'Billing'],
      ],
    },
    links: {
      crumbs: ['Engineering', 'Changes', '#42'],
      title: 'Change context',
      lead: 'Records that the agent found for this change, across connected tools.',
      nav: [
        ['item', 'Dashboard'],
        ['item', 'Shipments'],
        ['item', 'Carriers'],
        ['head', 'Engineering'],
        ['item', 'Changes', 'current'],
        ['item', 'Incidents'],
        ['item', 'Releases'],
      ],
    },
    approval: {
      crumbs: ['Inbox', 'Approvals'],
      title: 'Approvals',
      lead: 'The agent waits for a person before it writes to a shared tool.',
      nav: [
        ['item', 'Dashboard'],
        ['item', 'Inbox'],
        ['sub', 'Approvals', 1],
        ['sub', 'Mentions'],
        ['item', 'Shipments'],
        ['item', 'Carriers'],
        ['item', 'Invoices'],
      ],
    },
    approved: {
      crumbs: ['Inbox', 'Approvals', 'Post a message'],
      title: 'Post a message',
      lead: 'The approved write and the channel that got it.',
      nav: [
        ['item', 'Dashboard'],
        ['item', 'Inbox'],
        ['sub', 'Approvals', 'current'],
        ['sub', 'Mentions'],
        ['item', 'Shipments'],
        ['item', 'Carriers'],
        ['item', 'Invoices'],
      ],
    },
  }),
}

const mallowbay = {
  option: 'B',
  name: 'Mallowbay',
  style: 'warm, consumer',
  initials: 'JR',
  user: 'Jo Reyes',
  search: 'Search stays, guests, bookings',
  mark: `<svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
    <circle cx="15" cy="15" r="15" fill="#c2452d"/>
    <path d="M7 18a8 8 0 0 1 16 0" fill="none" stroke="#fff6ec" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M6 22h18" stroke="#fff6ec" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  css: `
#livery-app, #livery-app .biscuit {
  --app-font: ui-rounded, "SF Pro Rounded", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --app-heading-font: Georgia, "Iowan Old Style", "Times New Roman", serif;
  --app-brand-font: Georgia, "Iowan Old Style", serif;
  --app-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  --app-size: 15px; --app-pad: 1.75rem; --app-panel-pad: 1.4rem; --app-panel-radius: 16px;
  --app-bg: #fbf6ef; --app-text: #2b1f1a; --app-muted: #6b564b; --app-line: #ecdccd;
  --app-bar-bg: #fffaf4; --app-bar-text: #2b1f1a; --app-bar-muted: #6b564b; --app-bar-line: #ecdccd;
  --app-search-bg: #f3e8dc; --app-avatar-bg: #f6c9a8; --app-avatar-text: #5a2a17;
  --app-nav-bg: #fbf6ef; --app-nav-text: #4a3a32; --app-nav-active-bg: #fbe1d6; --app-nav-active-text: #8a2b17;
  --app-shadow: 0 1px 2px rgb(90 50 30 / 0.06), 0 6px 18px rgb(90 50 30 / 0.07);
  --app-btn-pad: 0.45rem 1.1rem; --app-crumb-sep: '·';
  --biscuit-text: #2b1f1a; --biscuit-muted: #6b564b; --biscuit-surface: #ffffff;
  --biscuit-surface-alt: #fbf3ea; --biscuit-border: #b99f8b; --biscuit-accent: #b83f28;
  --biscuit-accent-text: #ffffff; --biscuit-radius: 12px; --biscuit-gap: 0.75rem;
}
#livery-app .lv-title, #livery-app .biscuit-connect__title, #livery-app .biscuit-approval__title,
#livery-app .lv-panel__title { font-family: var(--app-heading-font); font-weight: 600; }
#livery-app .lv-title { font-size: 1.9rem; }
#livery-app .biscuit-button { border-radius: 999px; }
#livery-app .biscuit-connect__connector { border-color: var(--app-line); box-shadow: var(--app-shadow); }
#livery-app .biscuit-approval { box-shadow: var(--app-shadow); }
#livery-app .lv-nav__item { border-radius: 999px; }
`,
  pages: pages({
    connect: {
      crumbs: ['Settings', 'Connected apps'],
      title: 'Connected apps',
      lead: 'Bring your team tools into Mallowbay. Your concierge agent uses them to help guests and staff.',
      nav: [
        ['item', 'Today'],
        ['item', 'Bookings'],
        ['item', 'Guests'],
        ['item', 'Properties'],
        ['head', 'Your team'],
        ['item', 'Settings'],
        ['sub', 'Profile'],
        ['sub', 'Connected apps', 'current'],
        ['sub', 'Team'],
      ],
    },
    links: {
      crumbs: ['Product', 'Releases', '#42'],
      title: 'What is linked to #42',
      lead: 'The concierge agent joined this change with the chat that mentions it.',
      nav: [
        ['item', 'Today'],
        ['item', 'Bookings'],
        ['item', 'Guests'],
        ['head', 'Product'],
        ['item', 'Releases', 'current'],
        ['item', 'Feedback'],
      ],
    },
    approval: {
      crumbs: ['Inbox', 'Needs you'],
      title: 'Needs your OK',
      lead: 'The agent asks before it posts where other people can see it.',
      nav: [
        ['item', 'Today'],
        ['item', 'Inbox'],
        ['sub', 'Needs you', 1],
        ['sub', 'Messages'],
        ['item', 'Bookings'],
        ['item', 'Guests'],
        ['item', 'Properties'],
      ],
    },
    approved: {
      crumbs: ['Inbox', 'Needs you', 'Post a message'],
      title: 'All done',
      lead: 'You approved the message. Here it is in the channel.',
      nav: [
        ['item', 'Today'],
        ['item', 'Inbox'],
        ['sub', 'Needs you', 'current'],
        ['sub', 'Messages'],
        ['item', 'Bookings'],
        ['item', 'Guests'],
        ['item', 'Properties'],
      ],
    },
  }),
}

const voltmoth = {
  option: 'C',
  name: 'voltmoth',
  style: 'dark, developer tool',
  initials: 'SO',
  user: 'sam@ops',
  search: '⌘K  search traces, services, agents',
  mark: `<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
    <path d="M14 2l11 6v12l-11 6-11-6V8z" fill="none" stroke="#a3e635" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M7 15h4l2-5 3 9 2-4h3" fill="none" stroke="#a3e635" stroke-width="2" stroke-linejoin="round"
      stroke-linecap="round"/></svg>`,
  css: `
#livery-app, #livery-app .biscuit {
  --app-font: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --app-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --app-brand-font: var(--app-mono); --app-brand-spacing: -0.02em;
  --app-size: 14px; --app-pad: 1.25rem; --app-panel-pad: 1rem; --app-panel-radius: 8px;
  --app-bg: #0a0e13; --app-text: #e6edf3; --app-muted: #9aa7b4; --app-line: #243140;
  --app-bar-bg: #0a0e13; --app-bar-text: #e6edf3; --app-bar-muted: #9aa7b4; --app-bar-line: #243140;
  --app-search-bg: #141b24; --app-avatar-bg: #1f2a36; --app-avatar-text: #a3e635;
  --app-nav-bg: #0d1218; --app-nav-text: #b6c2ce; --app-nav-active-bg: #1a2410; --app-nav-active-text: #c6f36b;
  --app-shadow: none; --app-btn-pad: 0.3rem 0.8rem; --app-crumb-sep: '/';
  --biscuit-text: #e6edf3; --biscuit-muted: #9aa7b4; --biscuit-surface: #111820;
  --biscuit-surface-alt: #18212b; --biscuit-border: #3a4a5c; --biscuit-accent: #a3e635;
  --biscuit-accent-text: #0a0e13; --biscuit-danger: #ff7b72; --biscuit-danger-surface: #2d1214;
  --biscuit-warning: #e3b341; --biscuit-warning-surface: #2a2111; --biscuit-ok: #7ee787;
  --biscuit-radius: 6px; --biscuit-gap: 0.5rem; --biscuit-font: var(--app-font);
  color-scheme: dark;
}
#livery-app .lv-crumbs, #livery-app .lv-nav__head, #livery-app .lv-search,
#livery-app .biscuit-kind, #livery-app .biscuit-status, #livery-app .biscuit-button,
#livery-app .biscuit-fields__name, #livery-app .biscuit-approval__facts dt,
#livery-app .biscuit-linked__connector, #livery-app [data-biscuit-author], #livery-app time,
#livery-app .lv-panel__title { font-family: var(--app-mono); }
#livery-app .biscuit-button { font-size: 0.8rem; }
#livery-app .biscuit-input { background: #0a0e13; }
#livery-app .biscuit-approval__action code, #livery-app .biscuit-work-item__key {
  color: #a3e635; background: #1a2410; padding: 0.05rem 0.35rem; border-radius: 4px; }
#livery-app .biscuit-link { color: #b5ec5a; }
#livery-app .biscuit-button:not(.biscuit-button--primary):not(.biscuit-button--danger) { background: #18212b; }
`,
  pages: pages({
    connect: {
      crumbs: ['org/acme', 'settings', 'integrations'],
      title: 'Integrations',
      lead: 'Give your on-call agent read access to the tools your team uses.',
      nav: [
        ['item', 'Traces'],
        ['item', 'Logs'],
        ['item', 'Services'],
        ['item', 'Agents'],
        ['head', 'Org'],
        ['item', 'Settings'],
        ['sub', 'API keys'],
        ['sub', 'Integrations', 'current'],
        ['sub', 'Members'],
      ],
    },
    links: {
      crumbs: ['org/acme', 'deploys', 'acme/app#42'],
      title: 'Deploy context',
      lead: 'Records the agent linked to this deploy.',
      nav: [
        ['item', 'Traces'],
        ['item', 'Logs'],
        ['item', 'Services'],
        ['head', 'Changes'],
        ['item', 'Deploys', 'current'],
        ['item', 'Incidents'],
        ['item', 'Agents'],
      ],
    },
    approval: {
      crumbs: ['org/acme', 'agents', 'approvals'],
      title: 'Pending approvals',
      lead: 'Writes that wait for a human before they run.',
      nav: [
        ['item', 'Traces'],
        ['item', 'Logs'],
        ['item', 'Services'],
        ['item', 'Agents'],
        ['sub', 'Runs'],
        ['sub', 'Approvals', 1],
        ['sub', 'Policies'],
      ],
    },
    approved: {
      crumbs: ['org/acme', 'agents', 'approvals', 'slack.chat.postMessage'],
      title: 'Approval resolved',
      lead: 'The write ran. The channel mirror now holds the reply.',
      nav: [
        ['item', 'Traces'],
        ['item', 'Logs'],
        ['item', 'Services'],
        ['item', 'Agents'],
        ['sub', 'Runs'],
        ['sub', 'Approvals', 'current'],
        ['sub', 'Policies'],
      ],
    },
  }),
}

module.exports = [brindlemoor, mallowbay, voltmoth]
