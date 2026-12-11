import type { Reference } from '@biscuit-ts/core'
import { pullRef } from '@biscuit-ts/github/base'
import { DEFAULT_APP_URL } from './mapping.js'

// The same names as the references of the GitHub connector.
const OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})'
const REPO = '[A-Za-z0-9._-]{1,100}'

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Finds the links to a pull request page of Kiln in any text:
 * `https://ember-workbench.dev/kiln/app/#/pr/{owner}/{repo}/{number}/{tab}`.
 *
 * The route is in app/app/route-map.ts of Kiln, and the app uses the hash for its routes
 * (`locationType: 'hash'` in app/config/environment.js). The page shows a GitHub pull request,
 * and this connector mirrors no pull request. So the target is the `pull_request` record of
 * the GitHub connector.
 *
 * The desktop app loads from `kiln://app`. Kiln registers no handler that opens such a link
 * from outside the app, so that form is not a reference.
 */
export function kilnReferences(appUrl: string = DEFAULT_APP_URL): readonly Reference[] {
  const base = appUrl
    .replace(/#.*$/, '')
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
  return [
    {
      pattern: new RegExp(
        `https?://${escape(base)}/?#/pr/(${OWNER})/(${REPO})/(\\d{1,10})(?![\\w.-])`,
        'g',
      ),
      resolve(match) {
        const repo = match[2]!
        if (repo === '.' || repo === '..') return undefined
        return pullRef(`${match[1]!}/${repo}`, match[3]!)
      },
    },
  ]
}
