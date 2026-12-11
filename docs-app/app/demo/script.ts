// The script of the demo "agent". It is not a model: the calls are fixed, in this order.
// Each call goes through a real tool of `createTools`.
/** The channel of the fake Slack. The same value is in lib/fake/fixtures.ts. */
const CHANNEL = 'C0RELEASES'

export interface ScriptStep {
  /** What the scripted agent "says" before the call. */
  readonly say: string
  /** The name of the tool, as `createTools` gives it. */
  readonly tool: string
  readonly input: Record<string, unknown>
  /**
   * The generated UI that the scripted agent "writes" after the call: Marquetry spec elements.
   * A real agent writes these from the catalog prompt. Here they are fixed, like the calls.
   */
  readonly ui?: (result: { approvalId?: string }) => readonly UiElement[]
}

/** One element of a Marquetry spec: a component of the Biscuit catalog, and its props. */
export interface UiElement {
  readonly type: string
  readonly props: Record<string, unknown>
}

export const PULL_REQUEST = {
  connector: 'github',
  type: 'pull_request',
  id: 'acme/app#42',
} as const

export const SCRIPT: readonly ScriptStep[] = [
  {
    say: 'I search the mirror for the pull request.',
    tool: 'biscuit_search',
    input: { text: 'retry webhook', connectors: ['github'] },
  },
  {
    say: 'I read the links of the pull request.',
    tool: 'biscuit_links',
    input: { ...PULL_REQUEST },
    // References only: the app loads each record through the API, so the policy applies.
    ui: () => [
      { type: 'BiscuitRecordCard', props: { ...PULL_REQUEST } },
      {
        type: 'BiscuitLinkedRecords',
        props: { ...PULL_REQUEST, title: 'Linked to this pull request' },
      },
    ],
  },
  {
    say: 'A Slack message asks for a review. I post a reply in the channel.',
    tool: 'slack_chat_postMessage',
    input: { channel: CHANNEL, text: 'I can review acme/app#42 today.' },
    // The agent can only place the card. The one prop is the id: the card reads the rest
    // from the server.
    ui: result =>
      result.approvalId
        ? [{ type: 'BiscuitApproval', props: { approvalId: result.approvalId } }]
        : [],
  },
]
