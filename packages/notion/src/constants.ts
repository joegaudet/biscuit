/** The connector id. */
export const NOTION = 'notion'

/** `DEFAULT_BASE_URL` of the SDK (`constants.ts`) plus the `/v1/` prefix of `Client.ts`. */
export const BASE_URL = 'https://api.notion.com/v1'

/**
 * `Client.defaultNotionVersion` of `@notionhq/client` 5.35.0. The extracted schema carries the
 * same value in `info.version`, and a test compares the two.
 */
export const DEFAULT_NOTION_VERSION = '2025-09-03'

/** The settings of the connector, from `createBiscuit({ settings: { notion: { … } } })`. */
export interface NotionSettings {
  /** Replaces the `Notion-Version` header. Default: `DEFAULT_NOTION_VERSION`. */
  readonly notionVersion?: string
  /**
   * The backfill reads pages and data sources that changed in the last N days.
   * Default 90. `0` reads each one.
   */
  readonly backfillDays?: number
  /** The number of results of one search request of the sync. Default 20, 100 at most. */
  readonly syncPageSize?: number
  /** How deep the sync reads the blocks of a page for its text. Default 2 levels. */
  readonly maxBlockDepth?: number
  /** The most block-list requests for the text of one page. Default 10. */
  readonly maxBlockRequests?: number
  /** The longest text of one page record, in characters. Default 20000. */
  readonly maxTextLength?: number
  /** `false`: the sync does not read the comments of each changed page. Default `true`. */
  readonly syncComments?: boolean
}

export const DEFAULTS = {
  backfillDays: 90,
  syncPageSize: 20,
  maxBlockDepth: 2,
  maxBlockRequests: 10,
  maxTextLength: 20_000,
} as const
