// References: the URLs of the Lumberyard app (CONTRACT.md, "App routes"; app/app/router.ts).
//
//   <app>/<org>/p/<page id>?thread=<thread id>   a thread on a page
//   <app>/<org>/notes/<note id>                   a note
//
// A link from before the tenants has no `<org>`. Lumberyard redirects it, so both forms match.
// A page URL with no `thread` gives no ref: the connector does not mirror the pages.
import type { Reference } from '@biscuit-ts/core'
import { normalizeBaseUrl } from './auth.js'
import { ref } from './records.js'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
// A team slug is a GitHub login in lower case, or `<login>-team`.
const ORG = '(?:/[a-z0-9][a-z0-9-]{0,48})?'

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The references for the given app URLs (origins). */
export function appReferences(appUrls: readonly string[]): Reference[] {
  if (appUrls.length === 0) return []
  const bases = `(?:${appUrls.map(url => escape(normalizeBaseUrl(url))).join('|')})`
  return [
    {
      pattern: new RegExp(
        `${bases}${ORG}/p/[A-Za-z0-9._~%/-]{1,300}\\?(?:[A-Za-z0-9._~%=-]{1,100}&){0,5}thread=(${UUID})`,
        'g',
      ),
      resolve: match => (match[1] ? ref('thread', match[1]) : undefined),
    },
    {
      pattern: new RegExp(`${bases}${ORG}/notes/(${UUID})`, 'g'),
      resolve: match => (match[1] ? ref('document', match[1]) : undefined),
    },
  ]
}
