// References: the dashboard URL of a flag.
//
// The dashboard uses hash routes: `<dashboard>/#/flags/<key>` (apps/dashboard/app/router.ts,
// `locationType: 'hash'`). The URL has no environment: the dashboard keeps it in the session.
// The host app chooses where it serves the dashboard, and a `Reference` cannot read a setting.
// So the default connector has no reference. `createBenchdog({ dashboardUrls, linkEnvironment })`
// makes a connector that knows the dashboard URLs of the host.
import type { Reference } from '@biscuit-ts/core'
import { normalizeBaseUrl } from './auth.js'
import { ref, scopedId } from './records.js'

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * A reference for the flag pages of the given dashboards. A match resolves to the flag in
 * `environment`, because the URL does not name an environment.
 */
export function flagReferences(dashboardUrls: readonly string[], environment: string): Reference[] {
  if (dashboardUrls.length === 0) return []
  const bases = dashboardUrls.map(url => escape(normalizeBaseUrl(url, 'dashboardUrls')))
  return [
    {
      // The flag key pattern is `^[a-z0-9][a-z0-9_.:-]*$` (spec/schema/flag.schema.json). A key in
      // a URL can be percent-encoded. The last character is not `.` or `:`, so a sentence can end.
      pattern: new RegExp(
        `(?:${bases.join('|')})/?#/flags/([a-z0-9](?:[a-z0-9A-F_.:%-]{0,200}[a-z0-9A-F_-])?)`,
        'g',
      ),
      resolve(match) {
        let key: string
        try {
          key = decodeURIComponent(match[1] ?? '')
        } catch {
          return undefined
        }
        if (!/^[a-z0-9][a-z0-9_.:-]*$/.test(key)) return undefined
        return ref('flag', scopedId(environment, key))
      },
    },
  ]
}
