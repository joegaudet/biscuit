import type { RecordRef, Reference } from '@biscuit-ts/core'
import { githubHosts } from './hosts.js'
import { ANCHORS, commentRef, issueRef, pullRef, type CommentType } from './mapping.js'

// An owner: letters, digits and single hyphens. A repository: letters, digits, `.`, `_`, `-`.
const OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})'
const REPO = '[A-Za-z0-9._-]{1,100}'

const ANCHOR_TYPE = new Map<string, CommentType>(
  (Object.entries(ANCHORS) as [CommentType, string][]).map(([type, anchor]) => [anchor, type]),
)

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** `.git`, `.` and `..` are not names of a repository. */
function repoName(owner: string, repo: string): string | undefined {
  const name = repo.replace(/\.$/, '')
  if (name === '' || name === '.' || name === '..' || name.endsWith('.git')) return undefined
  return `${owner}/${name}`
}

/**
 * The patterns that find GitHub records in any text.
 *
 * 1. A URL of an issue or a pull request: `https://github.com/{owner}/{repo}/issues/{n}` and
 *    `…/pull/{n}`. With a comment anchor (`#issuecomment-1`, `#discussion_r1`,
 *    `#pullrequestreview-1`), the target is the comment.
 * 2. The short form `owner/repo#123`. It does not say if 123 is an issue or a pull request,
 *    and the two share one row of numbers. So two patterns match it: one gives the issue, one
 *    gives the pull request. The link pass stores both links, and only one target exists.
 *
 * A bare `#123` is not a reference: it names no repository, and `resolve` does not get the
 * record that holds the text. Commits are not in the mirror, so commit URLs are skipped.
 */
export function githubReferences(baseUrl?: string): readonly Reference[] {
  const web = githubHosts(baseUrl).web
  const host = escape(web.replace(/^https:\/\//, ''))
  const url = new RegExp(
    `https?://(?:www\\.)?${host}/(${OWNER})/(${REPO})/(issues|pull)/(\\d+)` +
      `(?:[\\w/]*#(issuecomment-|discussion_r|pullrequestreview-)(\\d+))?`,
    'g',
  )
  // Not after a word, a slash, a dot or a hyphen: that is the middle of a path or a URL.
  const short = `(?<![\\w/.-])(${OWNER})/(${REPO})#(\\d+)\\b`

  const shortForm = (make: (repo: string, number: string) => RecordRef): Reference => ({
    pattern: new RegExp(short, 'g'),
    resolve(match) {
      const repo = repoName(match[1]!, match[2]!)
      return repo ? make(repo, match[3]!) : undefined
    },
  })

  return [
    {
      pattern: url,
      resolve(match) {
        const repo = repoName(match[1]!, match[2]!)
        if (!repo) return undefined
        const anchor = match[5] ? ANCHOR_TYPE.get(match[5]) : undefined
        if (anchor) return commentRef(anchor, repo, match[6]!, match[4]!)
        return match[3] === 'pull' ? pullRef(repo, match[4]!) : issueRef(repo, match[4]!)
      },
    },
    shortForm(issueRef),
    shortForm(pullRef),
  ]
}
